// Links in account emails come back to the site with the result after the # (Supabase's format).
//   'recovery' = a working "reset your password" link, 'session' = another working link (email
//   confirmation), 'expired' = the link is too old or was already used, '' = not an email link.
export function readAuthReturn(hash) {
  const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  if (params.get('access_token')) return params.get('type') === 'recovery' ? 'recovery' : 'session';
  return params.get('error_code') || params.get('error') ? 'expired' : '';
}
