import { serve } from '@hono/node-server';
import app from './index';

const port = Number(process.env.PORT) || 5001;

serve(
  {
    fetch: (request) =>
      app.fetch(request, {
        ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
        ALLOW_PRIVATE_TARGETS: process.env.ALLOW_PRIVATE_TARGETS,
      }),
    port,
  },
  (info) => {
    console.log(`Putman Edge Runner listening on http://localhost:${info.port}`);
  }
);
