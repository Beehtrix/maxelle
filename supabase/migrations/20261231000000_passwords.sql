-- People may sign in with an email and a password. The hook is switched off in the settings first:
-- while it still names this function, no sign-in works without it.
drop function maxelle.no_password(jsonb);
revoke usage on schema maxelle from supabase_auth_admin;
