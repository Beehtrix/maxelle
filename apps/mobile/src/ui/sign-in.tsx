import { useEffect, useState } from 'react';
import { codeLength, passwordLeast, type Provider } from '../../../../packages/sync/auth';
import { useCloud, useServices } from '../services/context';
import { AppleButton } from './apple-button';
import { Button, Field } from './controls';
import { T } from './text';

/** Apple on an iPhone, Google, GitHub, and an email with a password. */
export function SignIn({
  disabled = false,
  onProvider,
  run,
}: {
  disabled?: boolean;
  onProvider: (provider: Provider | 'apple') => void;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const services = useServices();
  const cloud = useCloud();
  const mail = services.emailSignIn ? cloud.mail : undefined;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signIn = () => void run(() => services.cloud.password(email, password));
  if (mail) return <CodeFromEmail key={mail.email} {...mail} run={run} />;
  return (
    <>
      {services.appleSignIn ? (
        <>
          <AppleButton disabled={disabled} onPress={() => onProvider('apple')} />
          <T kind="note" style={{ textAlign: 'center' }}>
            Do you use Maxelle on a computer? Sign in here the way you do there.
          </T>
        </>
      ) : null}
      <Button
        label="Continue with Google"
        disabled={disabled}
        onPress={() => onProvider('google')}
      />
      <Button
        label="Continue with GitHub"
        kind="secondary"
        disabled={disabled}
        onPress={() => onProvider('github')}
      />
      {services.emailSignIn ? (
        <>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="username"
            maxLength={254}
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            textContentType="password"
            maxLength={72}
            returnKeyType="go"
            onSubmitEditing={() => {
              if (!disabled && email.trim() && password) signIn();
            }}
          />
          <Button
            label="Sign in"
            kind="secondary"
            disabled={disabled || !email.trim() || !password}
            onPress={signIn}
          />
          <Button
            label="New here, or forgot the password?"
            kind="ghost"
            disabled={disabled || !email.trim()}
            onPress={() => void run(() => services.cloud.email(email))}
          />
        </>
      ) : null}
    </>
  );
}

function CodeFromEmail({
  email,
  resendAt,
  run,
}: {
  email: string;
  resendAt: number;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const services = useServices();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [wait, setWait] = useState(() => Date.now() < resendAt);
  useEffect(() => {
    setWait(Date.now() < resendAt);
    const timer = setTimeout(() => setWait(false), Math.max(0, resendAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAt]);
  const ready = code.length === codeLength && password.length >= passwordLeast;
  const send = () => void run(() => services.cloud.otp(code, password));
  return (
    <>
      <T kind="note">
        Enter the {codeLength} digit code sent to {email} and choose a password. Other devices may
        ask you to sign in again.
      </T>
      <Field
        label="Code"
        value={code}
        onChangeText={(typed) => setCode(typed.replace(/\D/g, '').slice(0, codeLength))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        autoFocus
      />
      <Field
        label={`New password, at least ${passwordLeast} characters`}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        maxLength={72}
        returnKeyType="go"
        onSubmitEditing={() => {
          if (ready) send();
        }}
      />
      <Button label="Continue" disabled={!ready} onPress={send} />
      <Button
        label="Resend code"
        kind="ghost"
        disabled={wait}
        onPress={() => void run(() => services.cloud.email(email))}
      />
      <Button
        label="Use another email"
        kind="ghost"
        onPress={() => void run(() => services.cloud.act('cancel'))}
      />
    </>
  );
}
