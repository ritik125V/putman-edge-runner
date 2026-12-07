import { validateTargetUrl } from './ssrfGuard';

export interface IWorkflowStepData {
  stepId: string;
  name: string;
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  bodyPayload?: string;
  expectedStatusCode?: number;
  carryCookies?: boolean;
  captureCookies?: boolean;
  skipped?: boolean;
  extractVariables?: Array<{
    varName: string;
    jsonPath: string;
  }>;
}

export interface IStepLogTelemetry {
  stepIndex?: number;
  stepId: string;
  stepName: string;
  method: string;
  url: string;
  requestHeaders: Record<string, string>;
  requestBody?: string;
  statusCode: number;
  responseHeaders?: Record<string, string>;
  responseBody?: unknown;
  responseSnippet?: string;
  latencyMs: number;
  status: 'success' | 'failed' | 'error' | 'skipped';
  errorMessage?: string;
  capturedCookies?: Record<string, string>;
  extractedVars?: Record<string, string>;
  timestamp: string;
}

export interface IWorkflowRunSummary {
  workflowName: string;
  startedAt: string;
  finishedAt: string;
  totalTimeMs: number;
  totalSteps: number;
  successSteps: number;
  failedSteps: number;
  overallStatus: 'success' | 'failed' | 'error';
  steps: IStepLogTelemetry[];
}

export interface RunnerExecutionOptions {
  allowPrivateTargets?: boolean;
}

const MAX_INLINE_MEDIA_BYTES = 2.5 * 1024 * 1024;
const MAX_SNIPPET_CHARS = 20000;

/**
 * Extracts a value from nested JSON objects/arrays via dot or bracket notation
 * (e.g. `data.token`, `$.user.id`, `items[1].value`).
 */
export function getValueByPath(obj: unknown, path: string): unknown {
  if (!obj || !path) return undefined;
  const normalized = path
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/^\./, '');

  const keys = normalized.split('.').filter(Boolean);
  let current: any = obj;

  for (const key of keys) {
    if (current === undefined || current === null) return undefined;
    current = current[key];
  }
  return current;
}

/**
 * Replaces `{{varName}}` placeholders with values from `variablesContext`.
 */
export function interpolateVariables(
  template: string = '',
  variablesContext: Record<string, string> = {}
): string {
  if (!template) return template;
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, varName) => {
    return variablesContext[varName] !== undefined ? variablesContext[varName] : match;
  });
}

/**
 * Splits combined Set-Cookie header strings without breaking `Expires=Mon, 07 Dec ...` commas.
 */
function splitCombinedSetCookie(headerValue: string): string[] {
  return headerValue.split(/,(?=\s*[^;=,\s]+=)/g);
}

/**
 * Parses `Set-Cookie` response headers into a `{ name: value }` dictionary.
 */
export function parseSetCookieHeaders(responseHeaders: Headers): Record<string, string> {
  const cookieDict: Record<string, string> = {};
  try {
    const rawList: string[] =
      typeof (responseHeaders as any).getSetCookie === 'function'
        ? (responseHeaders as any).getSetCookie()
        : responseHeaders.get('set-cookie')
          ? [responseHeaders.get('set-cookie') as string]
          : [];

    for (const item of rawList) {
      for (const part of splitCombinedSetCookie(item)) {
        const pair = part.split(';')[0].trim();
        const eqIndex = pair.indexOf('=');
        if (eqIndex > 0) {
          const key = pair.slice(0, eqIndex).trim();
          const val = pair.slice(eqIndex + 1).trim();
          if (key) {
            cookieDict[key] = val;
          }
        }
      }
    }
  } catch {
    // Ignore malformed cookie headers
  }
  return cookieDict;
}

function encodeArrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Executes a single HTTP API step from the edge runner (0 browser CORS limits).
 */
export async function executeSingleStep(
  step: IWorkflowStepData,
  variablesContext: Record<string, string> = {},
  cookiesContext: Record<string, string> = {},
  options: RunnerExecutionOptions = {}
): Promise<IStepLogTelemetry> {
  const stepStartTime = Date.now();

  let finalUrl = interpolateVariables(step.url || '', variablesContext);

  if (step.queryParams && Object.keys(step.queryParams).length > 0) {
    try {
      const urlObj = new URL(finalUrl);
      for (const [k, v] of Object.entries(step.queryParams)) {
        if (!k.trim()) continue;
        urlObj.searchParams.append(
          interpolateVariables(k, variablesContext),
          interpolateVariables(v, variablesContext)
        );
      }
      finalUrl = urlObj.toString();
    } catch {
      // Leave invalid URL to fail cleanly in validateTargetUrl below
    }
  }

  const finalHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(step.headers || {})) {
    finalHeaders[interpolateVariables(k, variablesContext)] = interpolateVariables(
      v,
      variablesContext
    );
  }

  if (step.carryCookies !== false && Object.keys(cookiesContext).length > 0) {
    const cookieStr = Object.entries(cookiesContext)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const existingCookieKey = Object.keys(finalHeaders).find(
      (k) => k.toLowerCase() === 'cookie'
    );
    if (existingCookieKey) {
      finalHeaders[existingCookieKey] += `; ${cookieStr}`;
    } else {
      finalHeaders['Cookie'] = cookieStr;
    }
  }

  let finalBody: string | undefined = undefined;
  if (step.bodyPayload && step.method !== 'GET' && step.method !== 'HEAD') {
    finalBody = interpolateVariables(step.bodyPayload, variablesContext);
  }

  const stepTelemetry: IStepLogTelemetry = {
    stepIndex: 1,
    stepId: step.stepId || 'step-1',
    stepName: step.name || 'API Step',
    method: step.method || 'GET',
    url: finalUrl,
    requestHeaders: finalHeaders,
    requestBody: finalBody,
    statusCode: 0,
    latencyMs: 0,
    status: 'success',
    timestamp: new Date().toISOString(),
  };

  const urlCheck = validateTargetUrl(finalUrl, options);
  if (!urlCheck.ok) {
    stepTelemetry.status = 'error';
    stepTelemetry.errorMessage = urlCheck.reason;
    stepTelemetry.latencyMs = Date.now() - stepStartTime;
    return stepTelemetry;
  }

  try {
    const response = await fetch(urlCheck.url.toString(), {
      method: step.method || 'GET',
      headers: Object.keys(finalHeaders).length > 0 ? finalHeaders : undefined,
      body: finalBody,
    });

    stepTelemetry.latencyMs = Date.now() - stepStartTime;
    stepTelemetry.statusCode = response.status;

    const respHeadersObj: Record<string, string> = {};
    response.headers.forEach((val, key) => {
      respHeadersObj[key] = val;
    });
    stepTelemetry.responseHeaders = respHeadersObj;

    let responseText = '';
    try {
      const contentType = (
        respHeadersObj['content-type'] ||
        response.headers.get('content-type') ||
        ''
      ).toLowerCase();
      const mimeOnly = contentType.split(';')[0].trim();
      const isBinaryMedia =
        (mimeOnly.startsWith('image/') && !mimeOnly.includes('svg')) ||
        mimeOnly === 'application/pdf' ||
        mimeOnly.startsWith('audio/') ||
        mimeOnly.startsWith('video/');

      if (isBinaryMedia) {
        const buf = await response.arrayBuffer();
        if (buf.byteLength <= MAX_INLINE_MEDIA_BYTES) {
          const dataUrl = `data:${mimeOnly};base64,${encodeArrayBufferToBase64(buf)}`;
          stepTelemetry.responseBody = dataUrl;
          stepTelemetry.responseSnippet = dataUrl;
        } else {
          const mb = (buf.byteLength / (1024 * 1024)).toFixed(2);
          stepTelemetry.responseBody = `[Media Payload: ${mimeOnly}, ${mb} MB - too large for inline preview]`;
          stepTelemetry.responseSnippet = String(stepTelemetry.responseBody);
        }
      } else {
        responseText = await response.text();
        stepTelemetry.responseSnippet =
          responseText.length > MAX_SNIPPET_CHARS
            ? responseText.substring(0, MAX_SNIPPET_CHARS) +
              '\n... (truncated for telemetry display)'
            : responseText;

        try {
          stepTelemetry.responseBody = JSON.parse(responseText);
        } catch {
          stepTelemetry.responseBody = responseText;
        }
      }
    } catch {
      stepTelemetry.responseSnippet = '[Binary / Non-text Response Payload]';
    }

    const expected = step.expectedStatusCode || 200;
    const isSuccess =
      response.status === expected ||
      (expected === 200 && response.status === 201) ||
      (expected === 201 && response.status === 200) ||
      (response.status >= 200 &&
        response.status < 300 &&
        (!step.expectedStatusCode ||
          step.expectedStatusCode === 200 ||
          step.expectedStatusCode === 201));

    if (!isSuccess) {
      stepTelemetry.status = 'failed';
      stepTelemetry.errorMessage = `Status code mismatch: Expected ${expected}, received ${response.status}`;
    } else {
      stepTelemetry.status = 'success';
    }

    if (step.captureCookies !== false) {
      const capturedCookies = parseSetCookieHeaders(response.headers);
      if (Object.keys(capturedCookies).length > 0) {
        stepTelemetry.capturedCookies = capturedCookies;
      }
    }

    if (step.extractVariables && Array.isArray(step.extractVariables) && responseText) {
      const extracted: Record<string, string> = {};
      try {
        const jsonParsed =
          typeof stepTelemetry.responseBody === 'object'
            ? stepTelemetry.responseBody
            : JSON.parse(responseText);
        for (const ext of step.extractVariables) {
          if (!ext.varName) continue;
          const val = getValueByPath(jsonParsed, ext.jsonPath);
          if (val !== undefined && val !== null) {
            extracted[ext.varName] =
              typeof val === 'object' ? JSON.stringify(val) : String(val);
          }
        }
      } catch {
        // Ignore JSON parse errors on non-JSON responses
      }

      if (Object.keys(extracted).length > 0) {
        stepTelemetry.extractedVars = extracted;
      }
    }

    return stepTelemetry;
  } catch (err: any) {
    stepTelemetry.latencyMs = Date.now() - stepStartTime;
    stepTelemetry.status = 'error';
    stepTelemetry.statusCode = 0;
    stepTelemetry.errorMessage =
      err?.message || 'Failed to execute edge API request';
    return stepTelemetry;
  }
}

/**
 * Executes a multi-step API workflow sequentially with cookie & variable carryover.
 */
export async function executeWorkflowFlow(
  steps: IWorkflowStepData[],
  workflowName: string = 'Workflow Journey',
  initialVariables: Record<string, string> = {},
  initialCookies: Record<string, string> = {},
  options: RunnerExecutionOptions = {}
): Promise<IWorkflowRunSummary> {
  const startTime = Date.now();
  const stepLogs: IStepLogTelemetry[] = [];
  let variablesContext: Record<string, string> = { ...initialVariables };
  let cookiesContext: Record<string, string> = { ...initialCookies };
  let overallStatus: 'success' | 'failed' | 'error' = 'success';

  for (let idx = 0; idx < steps.length; idx++) {
    const step = steps[idx];

    if (step.skipped) {
      stepLogs.push({
        stepIndex: idx + 1,
        stepId: step.stepId,
        stepName: step.name,
        method: step.method,
        url: step.url,
        requestHeaders: step.headers || {},
        statusCode: 0,
        responseBody: '',
        responseSnippet: '',
        latencyMs: 0,
        status: 'skipped',
        errorMessage: 'Step skipped by user',
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    const stepResult = await executeSingleStep(
      step,
      variablesContext,
      cookiesContext,
      options
    );
    stepResult.stepIndex = idx + 1;

    if (stepResult.extractedVars) {
      variablesContext = { ...variablesContext, ...stepResult.extractedVars };
    }
    if (stepResult.capturedCookies) {
      cookiesContext = { ...cookiesContext, ...stepResult.capturedCookies };
    }

    if (stepResult.status === 'failed' || stepResult.status === 'error') {
      overallStatus = 'failed';
    }

    stepLogs.push(stepResult);
  }

  const finishedAt = new Date().toISOString();

  return {
    workflowName,
    startedAt: new Date(startTime).toISOString(),
    finishedAt,
    totalTimeMs: Date.now() - startTime,
    totalSteps: steps.length,
    successSteps: stepLogs.filter((s) => s.status === 'success').length,
    failedSteps: stepLogs.filter(
      (s) => s.status === 'failed' || s.status === 'error'
    ).length,
    overallStatus,
    steps: stepLogs,
  };
}
