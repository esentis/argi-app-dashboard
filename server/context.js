// Shared setup for the server and the command-line sync.
import { AppleClient } from './apple.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { GoogleClient, readOAuthClient } from './google.js';

export function createContext() {
  const cfg = loadConfig();
  const db = openDb(cfg.dataDir);
  const apple = cfg.apple ? new AppleClient(cfg.apple) : null;
  const oauthClient = cfg.google?.oauthClientFile && !cfg.google.serviceAccountKeyFile
    ? readOAuthClient(cfg.google.oauthClientFile) : null;
  let google = null;
  const getGoogle = () => {
    if (!cfg.google) return null;
    if (google) return google;
    if (cfg.google.serviceAccountKeyFile) {
      google = new GoogleClient({ type: 'serviceAccount', keyFile: cfg.google.serviceAccountKeyFile }, cfg.google);
    } else if (oauthClient && db.get('google.refreshToken')) {
      google = new GoogleClient({ type: 'oauth', ...oauthClient, refreshToken: db.get('google.refreshToken') }, cfg.google);
    }
    return google;
  };
  const resetGoogle = () => { google = null; };
  return { cfg, db, apple, oauthClient, getGoogle, resetGoogle };
}
