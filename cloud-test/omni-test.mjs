import {readFileSync, realpathSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {httpServer} from './http.mjs';
import {testConfig, testApp} from './test-app.mjs';

process.umask(0o077);
const settings = testConfig(process.env);
const {config, directory} = settings;
const port = Number(process.env.PORT || 10000);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid PORT');
if (realpathSync(directory) !== directory || existsSync(join(directory, 'ledger.sqlite')) ||
    !readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => line.split(' ')[4] === directory))
  throw Error('Dedicated test disk required. No fallback to ephemeral or existing Quiz data.');
globalThis.fetch = async () => { throw Error('Outbound requests disabled on Omni test'); };
const app = testApp(join(directory, 'omni-test.sqlite'), settings);
const server = httpServer(app, config);
server.listen(port, '0.0.0.0', () => console.log('Omni test ready', config.revision));
for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => {
  server.close(() => app.close());
  server.closeIdleConnections();
});
