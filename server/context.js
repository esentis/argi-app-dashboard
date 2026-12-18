// Shared setup for the server and the command-line sync. reload() picks up a
// changed config.json (the setup screens call it after saving).
import { AppleClient } from './apple.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { GoogleClient, readOAuthClient } from './google.js';

export function createContext() {
  const ctx = {};
  let google = null;

  ctx.reload = () => {
    const cfg = loadConfig();
    ctx.cfg = cfg;
    ctx.db ||= openDb(cfg.dataDir);
    ctx.apple = null;
    ctx.oauthClient = null;
    ctx.problems = [];
    try {
      if (cfg.apple) ctx.apple = new AppleClient(cfg.apple);
    } catch (e) {
      ctx.problems.push(`App Store key: ${e.message}`);
    }
    try {
      if (cfg.google?.oauthClientFile && !cfg.google.serviceAccountKeyFile) ctx.oauthClient = readOAuthClient(cfg.google.oauthClientFile);
    } catch (e) {
      ctx.problems.push(`Google sign-in file: ${e.message}`);
    }
    google = null;
    return ctx;
  };

  ctx.getGoogle = () => {
    const { cfg, db } = ctx;
    if (!cfg.google) return null;
    if (google) return google;
    if (cfg.google.serviceAccountKeyFile) {
      google = new GoogleClient({ type: 'serviceAccount', keyFile: cfg.google.serviceAccountKeyFile }, cfg.google);
    } else if (ctx.oauthClient && db.get('google.refreshToken')) {
      google = new GoogleClient({ type: 'oauth', ...ctx.oauthClient, refreshToken: db.get('google.refreshToken') }, cfg.google);
    }
    return google;
  };
  ctx.resetGoogle = () => { google = null; };

  return ctx.reload();
}
