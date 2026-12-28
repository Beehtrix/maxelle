/**
 * The requests to Supabase Auth, shared by the desktop runtime and the phone. Plain fetch, no
 * session kept here: storing and renewing belong to the caller.
 */
import { cloud } from './cloud.js';

export type Provider = 'google' | 'github';
export const providers: readonly Provider[] = ['google', 'github'];
export const codeLength = 6;
export const resendMs = 60_000;
export const passwordLeast = 10;

/** A request with a time limit of the caller's choosing. */
export type Send = (url: string, init: RequestInit, ms: number) => Promise<Response>;

export class SignInError extends Error {
  readonly status: number;
  /** What the service calls the reason, when it gave one. */
  readonly reason: string;
  constructor(status: number, message: string, reason = '') {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

export interface Tokens {
  access: string;
  refresh: string;
  /** Seconds. */
  lasts: number;
  user: string;
  email: string;
}

const offline = 'Maxelle could not reach the sign-in service. Check your connection.';
/** Only these end a session. Anything else is worth another try. */
const over = new Set([400, 403, 404]);

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

export function emailOf(value: unknown): string {
  const email = typeof value === 'string' ? value.trim() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new SignInError(400, 'Enter an email address.');
  return email;
}

export function codeOf(value: unknown): string {
  const code = typeof value === 'string' ? value.replace(/\s/g, '') : '';
  if (code.length !== codeLength || !/^\d+$/.test(code))
    throw new SignInError(400, `Enter the ${codeLength} digits from the email.`);
  return code;
}

export function newPasswordOf(value: unknown): string {
  const password = typeof value === 'string' ? value : '';
  if (password.length < passwordLeast)
    throw new SignInError(400, `Choose a password of at least ${passwordLeast} characters.`);
  // The service compares no more bytes than this.
  if (new TextEncoder().encode(password).length > 72)
    throw new SignInError(400, 'That password is too long. Choose a shorter one.');
  return password;
}

function waitFor(response: Response, answer: Record<string, unknown>): string {
  const said = /after (\d+) second/.exec(String(answer.msg ?? answer.message ?? ''))?.[1];
  const seconds = Number(response.headers.get('retry-after') ?? said);
  return seconds > 0 && seconds <= 3600
    ? `Too many tries. Wait ${Math.ceil(seconds)} seconds and try again.`
    : 'Too many tries. Wait a few minutes and try again.';
}

async function post(
  send: Send,
  path: string,
  body: unknown,
  refused: string,
  failed = offline,
  access?: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await send(
      cloud.auth + path,
      {
        method: access ? 'PUT' : 'POST',
        headers: {
          apikey: cloud.publishableKey,
          'Content-Type': 'application/json',
          ...(access ? { Authorization: 'Bearer ' + access } : {}),
        },
        body: JSON.stringify(body),
        redirect: 'error',
      },
      20_000,
    );
  } catch {
    throw new SignInError(503, offline);
  }
  const answer = record(await response.json().catch(() => undefined));
  if (response.ok) return answer;
  if (response.status === 429) throw new SignInError(429, waitFor(response, answer));
  if (over.has(response.status) || response.status === 422)
    throw new SignInError(401, refused, String(answer.error_code ?? ''));
  throw new SignInError(503, failed);
}

function tokensOf(answer: Record<string, unknown>): Tokens {
  const user = record(answer.user);
  if (typeof answer.access_token !== 'string' || typeof answer.refresh_token !== 'string')
    throw new SignInError(503, offline);
  return {
    access: answer.access_token,
    refresh: answer.refresh_token,
    lasts: Number(answer.expires_in) || 3600,
    user: typeof user.id === 'string' ? user.id : '',
    email: typeof user.email === 'string' ? user.email.slice(0, 200) : '',
  };
}

export async function sendCode(send: Send, email: string): Promise<void> {
  await post(
    send,
    '/otp',
    { email, create_user: true },
    'No code could be sent to this address. Check it and try again.',
    'The email could not be sent. Try again in a few minutes.',
  );
}

const verifyCode = async (send: Send, email: string, code: string): Promise<Tokens> =>
  tokensOf(
    await post(
      send,
      '/verify',
      { type: 'email', email, token: code },
      'That code is wrong or has expired.',
    ),
  );

/** One answer for a wrong address and a wrong password, so nobody can ask who has an account. */
export async function signInWithPassword(
  send: Send,
  email: string,
  password: unknown,
): Promise<Tokens> {
  if (typeof password !== 'string' || !password) throw new SignInError(400, 'Enter your password.');
  return tokensOf(
    await post(
      send,
      '/token?grant_type=password',
      { email, password },
      'The email or the password is wrong.',
    ),
  );
}

async function setPassword(send: Send, access: string, password: string): Promise<void> {
  try {
    await post(
      send,
      '/user',
      { password },
      'The password could not be saved. Ask for a new code.',
      'The password could not be saved. Try again.',
      access,
    );
  } catch (error) {
    const reason = error instanceof SignInError ? error.reason : '';
    if (reason === 'same_password') return;
    if (reason === 'weak_password')
      throw new SignInError(
        400,
        'That password is easy to guess or known from a leak. Choose another one.',
      );
    throw error;
  }
}

/**
 * Signs in with the code from an email and sets the password, for a new account and for a forgotten
 * password alike. A code works once, so its session is kept until a password is accepted.
 */
export function createCodeSignIn(send: Send) {
  let proven: { email: string; code: string; tokens: Tokens } | undefined;
  return async (email: string, typed: unknown, chosen: unknown): Promise<Tokens> => {
    const code = codeOf(typed);
    const password = newPasswordOf(chosen);
    if (proven?.email !== email || proven.code !== code)
      proven = { email, code, tokens: await verifyCode(send, email, code) };
    const { tokens } = proven;
    await setPassword(send, tokens.access, password);
    proven = undefined;
    return tokens;
  };
}

export const exchangeCode = async (send: Send, code: string, verifier: string): Promise<Tokens> =>
  tokensOf(
    await post(
      send,
      '/token?grant_type=pkce',
      { auth_code: code, code_verifier: verifier },
      'Signing in did not work. Try again.',
    ),
  );

/** For the sign-in of the phone's system. The service checks that the token names this nonce. */
export const exchangeApple = async (send: Send, token: string, nonce: string): Promise<Tokens> =>
  tokensOf(
    await post(
      send,
      '/token?grant_type=id_token',
      { provider: 'apple', id_token: token, nonce },
      'Signing in with Apple did not work. Try again.',
    ),
  );

/**
 * A refresh token works once. Sending the one before again returns the live session, so a crash
 * before the new one was saved costs nothing.
 */
export const renew = async (send: Send, refresh: string): Promise<Tokens> =>
  tokensOf(
    await post(
      send,
      '/token?grant_type=refresh_token',
      { refresh_token: refresh },
      'Sign in again to keep syncing.',
    ),
  );

/** Ends the session of this device only. */
export async function signOut(send: Send, access: string): Promise<void> {
  await send(
    cloud.auth + '/logout?scope=local',
    {
      method: 'POST',
      headers: { apikey: cloud.publishableKey, Authorization: 'Bearer ' + access },
      redirect: 'error',
    },
    5000,
  );
}

/** The page the system browser opens. `back` carries the state of this one attempt. */
export function authorizeUrl(provider: Provider, back: string, challenge: string): string {
  const query = [
    ['provider', provider],
    ['redirect_to', back],
    ['code_challenge', challenge],
    ['code_challenge_method', 's256'],
  ]
    .map(([name, value]) => `${name}=${encodeURIComponent(value!)}`)
    .join('&');
  return `${cloud.auth}/authorize?${query}`;
}
