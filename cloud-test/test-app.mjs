// Runs only in the assembled test image. Do not pass process.env to the Quiz host.
import {readFileSync} from 'node:fs';
import {createApp} from './app.mjs';
import {readConfig} from './config.mjs';
import {dirname,join} from 'node:path';
import {withResearch} from './research.mjs';
import {gatedApp} from './gate.mjs';

const profile = JSON.parse(readFileSync(new URL('./profile.json', import.meta.url)));
export function testConfig(env) {
  const {OMNI_TEST_SECRET:secret, OMNI_TEST_INVITE_HASH:inviteHash, OMNI_TEST_OWNER_HASH:ownerHash} = env;
  if (env.OMNI_ENV !== 'test' || !env.RENDER ||
      env.RENDER_EXTERNAL_HOSTNAME !== 'omni-test-hatsuyuki017.onrender.com' ||
      profile.env.APP_ORIGIN !== 'https://' + env.RENDER_EXTERNAL_HOSTNAME ||
      profile.env.PUBLIC_API_ORIGIN !== profile.env.APP_ORIGIN ||
      profile.env.DATA_DIR !== '/var/omni-test' || profile.volume !== 'omni-test' ||
      profile.access !== 'invited' || profile.mail !== 'disabled' || profile.outlook !== 'disabled')
    throw Error('Expected the dedicated Omni test host and volume');
  for (const name of ['APP_ORIGIN','PUBLIC_API_ORIGIN','DATA_DIR','DATA_KEY','RENDER_DATA_SECRET',
    'OWNER_ACTIVATION_CODE','OWNER_SETUP_HASH','MAIL_FROM','SENDGRID_API_KEY','RESEND_API_KEY',
    'RENDER_DEPLOY_HOOK','OMNI_OUTLOOK_CLIENT_ID']) {
    if (env[name]) throw Error('Do not attach shared or production settings: ' + name);
  }
  if (!secret || secret.length < 32 || !/^[a-f0-9]{64}$/.test(inviteHash || '') ||
      (ownerHash && !/^[a-f0-9]{64}$/.test(ownerHash)) ||
      new Set([secret, inviteHash, ownerHash]).size !== 3) throw Error('Invalid dedicated test credentials');
  const config = readConfig({...profile.env, RENDER:'true', RENDER_DATA_SECRET:secret,
    OWNER_SETUP_HASH:ownerHash, RENDER_GIT_COMMIT:env.RENDER_GIT_COMMIT});
  if (config.sendMail || config.renderOrigin || !config.secure) throw Error('Unexpected external integration');
  config.pages = config.origin + '/omni/';
  return {config, inviteHash, directory:profile.env.DATA_DIR};
}

export function testApp(file, settings) {
  const {config, inviteHash} = settings;
  const app = createApp(file, config);
  const research = withResearch(app,config.origin,join(dirname(file),'research'));
  const gate = gatedApp(research, {origin:config.origin, inviteHash});
  return {fetch:gate.fetch, close:() => app.close()};
}
