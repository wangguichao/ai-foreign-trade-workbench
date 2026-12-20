CREATE TABLE IF NOT EXISTS connector_oauth_tokens (
  provider text PRIMARY KEY,
  fingerprint text NOT NULL,
  access_token_enc text NOT NULL,
  refresh_token_enc text NOT NULL,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
