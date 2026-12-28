import { createApp } from './app.js';
import { config } from './config.js';

const app = createApp();

app.listen(config.port, '0.0.0.0', () => {
  console.log(
    JSON.stringify({
      severity: 'INFO',
      message: `Meal Planner server listening on port ${config.port}`,
      appEnv: config.appEnv,
      dataStore: config.dataStore,
      version: config.appVersion,
      projectId: config.gcpProjectId,
    })
  );
});
