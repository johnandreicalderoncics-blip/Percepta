import { getConfig } from './env.js';
import { createApp } from './app.js';

const config = getConfig();
createApp(config).listen(config.port, () => {
  console.log(`Percepta API listening on port ${config.port}`);
});
