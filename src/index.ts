import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { executeSingleStep, executeWorkflowFlow } from './runnerEngine';

export interface RunnerEnv {
  ALLOWED_ORIGINS?: string;
  ALLOW_PRIVATE_TARGETS?: string;
}

const app = new Hono<{ Bindings: RunnerEnv }>();

app.use(
  '*',
  cors({
    origin: (origin, c) => {
      const configured = c.env?.ALLOWED_ORIGINS;
      if (!configured || !configured.trim()) {
        return origin || '*';
      }
      const allowed = configured
        .split(',')
        .map((item: string) => item.trim())
        .filter(Boolean);
      return allowed.includes(origin) ? origin : allowed[0] || '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })
);

app.get('/health', (c) => {
  return c.json({
    status: 'healthy',
    service: 'putman-edge-runner',
    version: '1.0.0',
    stateless: true,
    timestamp: new Date().toISOString(),
  });
});

app.get('/', (c) => {
  return c.json({
    name: 'Putman Edge Runner',
    description: 'Stateless 0-CORS HTTP execution relay for Putman',
    status: 'online',
    runtime: 'Cloudflare Workers / Node.js',
    endpoints: {
      health: 'GET /health',
      executeStep: 'POST /api/execute-step',
      executeFlow: 'POST /api/execute-flow',
    },
  });
});

async function handleExecuteStep(c: any) {
  try {
    const body = await c.req.json().catch(() => null);
    const { step, variablesContext, cookiesContext } = body || {};

    if (!step || !step.url || !step.method) {
      return c.json(
        { error: 'Valid step payload (url, method) is required' },
        400
      );
    }

    const allowPrivateTargets = c.env?.ALLOW_PRIVATE_TARGETS === 'true';
    const result = await executeSingleStep(
      step,
      variablesContext || {},
      cookiesContext || {},
      { allowPrivateTargets }
    );
    return c.json({ result });
  } catch (error: any) {
    console.error('Error executing single step:', error);
    return c.json(
      { error: error?.message || 'Failed to execute API step on edge' },
      500
    );
  }
}

async function handleExecuteFlow(c: any) {
  try {
    const body = await c.req.json().catch(() => null);
    const { steps, workflowName, variablesContext, cookiesContext } =
      body || {};

    if (!steps || !Array.isArray(steps) || steps.length === 0) {
      return c.json(
        { error: 'Valid workflow steps array is required' },
        400
      );
    }

    const allowPrivateTargets = c.env?.ALLOW_PRIVATE_TARGETS === 'true';
    const summary = await executeWorkflowFlow(
      steps,
      workflowName || 'API Workflow Run',
      variablesContext || {},
      cookiesContext || {},
      { allowPrivateTargets }
    );
    return c.json({ summary });
  } catch (error: any) {
    console.error('Error executing workflow flow:', error);
    return c.json(
      { error: error?.message || 'Failed to execute workflow flow on edge' },
      500
    );
  }
}

// Primary Putman client routes (/api/*) and root aliases
app.post('/api/execute-step', handleExecuteStep);
app.post('/execute-step', handleExecuteStep);
app.post('/api/execute-flow', handleExecuteFlow);
app.post('/execute-flow', handleExecuteFlow);

export default app;
