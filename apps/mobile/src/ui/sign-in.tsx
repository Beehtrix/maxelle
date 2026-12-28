import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { codeLength, passwordLeast, type Provider } from '../../../../packages/sync/auth';
import { useCloud, useServices } from '../services/context';
import { AppleButton } from './apple-button';
import { GitHubMark, GoogleMark } from './brand-mark';
import { Chip } from './chip';
import { Button, Field, Notice } from './controls';
import { Icon } from './icon';
import { PixelPortrait } from './pixel-portrait';
import { Step } from './step';
import { T } from './text';

type Run = (action: () => Promise<unknown>) => Promise<void>;

/** Apple on an iPhone, Google, GitHub, and an email with a password. */
export function SignIn({
  disabled,
  onProvider,
  run,
  notice,
  skip,
}: {
  disabled: boolean;
  onProvider: (provider: Provider | 'apple') => void;
  run: Run;
  notice: string;
  skip: ReactNode;
}) {
  const services = useServices();
  const cloud = useCloud();
  const mail = services.emailSignIn ? cloud.mail : undefined;
  const [withEmail, setWithEmail] = useState(false);
  if (mail) return <CodeFromEmail key={mail.email} {...mail} run={run} notice={notice} />;
  if (withEmail)
    return (
      <WithEmail
        disabled={disabled}
        run={run}
        notice={notice}
        onBack={() => {
          setWithEmail(false);
          void run(() => services.cloud.act('cancel'));
        }}
      />
    );
  return (
    <Step
      art={<PixelPortrait size={150} />}
      title="Sign in to Maxelle"
      lead="Your conversations, tasks and calendar on all your devices, encrypted before they leave this phone."
      actions={skip}
    >
      <View style={{ gap: 10, marginTop: 10 }}>
        {services.appleSignIn ? (
          <AppleButton disabled={disabled} onPress={() => onProvider('apple')} />
        ) : null}
        <Button
          label="Continue with Google"
          icon={<GoogleMark />}
          disabled={disabled}
          onPress={() => onProvider('google')}
        />
        <Button
          label="Continue with GitHub"
          icon={<GitHubMark />}
          kind="secondary"
          disabled={disabled}
          onPress={() => onProvider('github')}
        />
        {services.emailSignIn ? (
          <Button
            label="Continue with email"
            icon={<Icon name="mail" size={18} />}
            kind="secondary"
            disabled={disabled}
            onPress={() => setWithEmail(true)}
          />
        ) : null}
      </View>
      <Notice text={notice} />
      <T kind="small" style={{ textAlign: 'center' }}>
        New here? Any of these makes an account. If you use Maxelle on a computer, sign in the way
        you do there.
      </T>
    </Step>
  );
}

function WithEmail({
  disabled,
  run,
  notice,
  onBack,
}: {
  disabled: boolean;
  run: Run;
  notice: string;
  onBack: () => void;
}) {
  const services = useServices();
  const [making, setMaking] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const ready = !disabled && !!email.trim() && (making || !!password);
  const sendCode = () => run(() => services.cloud.email(email));
  const go = () => {
    if (ready) void (making ? sendCode() : run(() => services.cloud.password(email, password)));
  };
  return (
    <Step
      top
      title={making ? 'Create your account' : 'Welcome back'}
      lead={
        making
          ? `We send you a ${codeLength} digit code to begin.`
          : 'Sign in with your email and password.'
      }
      actions={<Button label="Other ways to sign in" kind="ghost" onPress={onBack} />}
    >
      <View
        accessibilityRole="tablist"
        style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}
      >
        <Chip label="Sign in" selected={!making} onPress={() => setMaking(false)} />
        <Chip label="Create account" selected={making} onPress={() => setMaking(true)} />
      </View>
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
        returnKeyType={making ? 'go' : 'next'}
        onSubmitEditing={making ? go : undefined}
      />
      {making ? null : (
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
          onSubmitEditing={go}
        />
      )}
      <Notice text={notice} />
      <Button
        label={making ? 'Send me a code' : 'Sign in with password'}
        disabled={!ready}
        onPress={go}
      />
      {making ? null : (
        <Button
          label="Forgot the password?"
          kind="ghost"
          disabled={disabled || !email.trim()}
          onPress={() => void sendCode()}
        />
      )}
    </Step>
  );
}

function CodeFromEmail({
  email,
  resendAt,
  run,
  notice,
}: {
  email: string;
  resendAt: number;
  run: Run;
  notice: string;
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
    <Step
      top
      title="Check your email"
      lead={`Enter the ${codeLength} digit code sent to ${email} and choose a password. Other devices may ask you to sign in again.`}
      actions={
        <>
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
      }
    >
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
      <Notice text={notice} />
      <Button label="Continue" disabled={!ready} onPress={send} />
    </Step>
  );
}
