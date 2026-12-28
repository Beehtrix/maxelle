import { approvalKey, setProfile } from '@maxelle/core';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Provider } from '../../../../packages/sync/auth';
import { pairCode } from '../../../../packages/sync/pair';
import { planNames, type Plan } from '../../../../packages/sync/plan';
import type { Works } from '../logic/onboarding';
import { useCloud, usePhone, useServices } from '../services/context';
import { Button, Field, Notice } from './controls';
import { DotArt } from './dot-art';
import { PermissionList } from './permission-list';
import { PixelPortrait } from './pixel-portrait';
import { PlanBadge, usePlan } from './plan';
import { ScanButton } from './scanner';
import { SignIn } from './sign-in';
import { Step } from './step';
import { T } from './text';
import { colors } from './theme';
import { useRun } from './use-run';

export function Welcome({ onDone }: { onDone: () => void }) {
  return (
    <Step
      art={<PixelPortrait size={260} />}
      title="Meet Maxelle"
      lead="She leads your own team of AI assistants, and helps you plan your day and get things done."
      actions={<Button label="Get started" onPress={onDone} />}
    />
  );
}

/** `joined` tells that the account already lives on another device, so there is a computer to add. */
export function AccountStep({
  onDone,
  onSkip,
}: {
  onDone: (joined: boolean) => void;
  onSkip: () => void;
}) {
  const services = useServices();
  const cloud = useCloud();
  const { error, run } = useRun();
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  // Signing in here goes on by itself. Coming back to a finished sign-in does not.
  const arrived = useRef(cloud.state === 'on' && !!cloud.last);
  const joined = useRef(cloud.state === 'on');
  if (cloud.state === 'code') joined.current = true;
  const synced = cloud.state === 'on' && !!cloud.last && !cloud.error;
  const done = () => onDone(joined.current);
  useEffect(() => {
    if (synced && !arrived.current) done();
  }, [synced]);

  const signIn = async (provider: Provider | 'apple') => {
    setBusy(true);
    setCancelled(false);
    await run(async () => {
      await services.cloud.act(provider);
      const after = services.cloud.snapshot();
      setCancelled(after.state === 'off' && !after.error);
    });
    setBusy(false);
  };
  const skip = <Button label="Use only this phone" kind="ghost" onPress={onSkip} />;
  const failure = error || cloud.error;

  if (!services.syncAvailable)
    return (
      <Step
        art={<DotArt drawing="link" />}
        title="Your account"
        lead="Signing in is not available on the phone yet. What you add here stays on this phone."
        actions={<Button label="Use only this phone" onPress={onSkip} />}
      />
    );
  if (cloud.state === 'code')
    return (
      <Step
        art={<DotArt drawing="link" />}
        title="Connect your computer"
        lead="On your computer, open Settings, Account and sync, and choose Show code. We never see it."
        actions={
          <>
            <ScanButton
              label="Scan to connect"
              kind="primary"
              where="On your computer, open Settings, Account and sync, and choose Show code."
              typing={{ label: 'Sync code', enter: services.cloud.enter, shown: true }}
              read={pairCode}
              run={run}
            />
            {skip}
          </>
        }
      >
        <Notice text={failure} />
      </Step>
    );
  if (cloud.state === 'on')
    return (
      <Step
        art={<DotArt drawing="link" />}
        title="You are signed in"
        lead={
          synced
            ? 'Your conversations, tasks and calendar sync with your other devices.'
            : 'Getting your things from your account…'
        }
        actions={
          synced ? (
            <Button label="Continue" onPress={done} />
          ) : (
            <>
              {cloud.error ? (
                <Button label="Try again" onPress={() => void run(services.cloud.now)} />
              ) : null}
              <Button label="Continue without waiting" kind="ghost" onPress={done} />
            </>
          )
        }
      >
        {!synced && !cloud.error ? (
          <ActivityIndicator color={colors.ink} accessibilityLabel="Syncing" />
        ) : null}
        <Notice text={failure} />
      </Step>
    );
  return (
    <SignIn
      disabled={busy || cloud.state === 'signing-in'}
      onProvider={(provider) => void signIn(provider)}
      run={run}
      skip={skip}
      notice={
        failure ||
        (cloud.state === 'signing-in'
          ? 'Finish signing in.'
          : cancelled
            ? 'Signing in was cancelled. Try again, or use only this phone.'
            : '')
      }
    />
  );
}

/** Lets this phone say yes to what the agents want to do on the computer. */
export function ComputerStep({ onDone }: { onDone: () => void }) {
  const { addApproval } = useServices();
  const added = usePhone().approvers.at(-1);
  const { error, run } = useRun();
  if (added)
    return (
      <Step
        art={<DotArt drawing="check" />}
        title="Your phone is connected"
        lead={`What your agents want to do on ${added.name} can now wait for your yes here.`}
        actions={<Button label="Continue" onPress={onDone} />}
      />
    );
  return (
    <Step
      art={<DotArt drawing="bell" />}
      title="Approve from here"
      lead="Agents ask before they act on your computer. To say yes from here, choose Add a phone there, in Settings, Account and sync."
      actions={
        <>
          <ScanButton
            label="Scan to approve"
            kind="primary"
            where="On your computer, open Settings, Account and sync, and choose Add a phone."
            typing={{ label: 'Code from your computer', enter: addApproval }}
            read={(data) => (approvalKey(data) ? data : undefined)}
            run={run}
          />
          <Button label="Later" kind="ghost" onPress={onDone} />
        </>
      }
    >
      <Notice text={error} />
    </Step>
  );
}

export function NameStep({
  value,
  onChange,
  onDone,
}: {
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const { store } = useServices();
  const { error, run } = useRun();
  const save = () => {
    if (value.trim())
      void run(async () => {
        await store.update((workspace) => setProfile(workspace, { name: value }));
        onDone();
      });
  };
  return (
    <Step
      art={<PixelPortrait size={140} />}
      title="What is your name?"
      lead="This is how your team will address you."
      actions={<Button label="Continue" disabled={!value.trim()} onPress={save} />}
    >
      <Field
        label="Name"
        value={value}
        onChangeText={onChange}
        onSubmitEditing={save}
        returnKeyType="next"
        autoComplete="given-name"
        maxLength={80}
      />
      <Notice text={error} />
    </Step>
  );
}

export function AboutStep({
  value,
  onChange,
  onDone,
}: {
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const { store } = useServices();
  const { error, run } = useRun();
  return (
    <Step
      art={<PixelPortrait size={140} />}
      title="What do you do?"
      lead="Your team reads this, so it can help with what matters to you."
      actions={
        <>
          <Button
            label="Continue"
            disabled={!value.trim()}
            onPress={() =>
              void run(async () => {
                await store.update((workspace) => setProfile(workspace, { about: value.trim() }));
                onDone();
              })
            }
          />
          <Button label="Skip" kind="ghost" onPress={onDone} />
        </>
      }
    >
      <Field
        label="About you"
        placeholder="For example, I design apps and I am launching a beta"
        value={value}
        onChangeText={onChange}
        multiline
        maxLength={4000}
      />
      <Notice text={error} />
    </Step>
  );
}

export function HowStep({ onDone }: { onDone: () => void }) {
  const models = useCloud().billing?.models;
  return (
    <Step
      art={<DotArt drawing="link" />}
      title="How Maxelle thinks"
      lead={
        models
          ? 'This phone answers you at once, with the models of your Maxelle plan. Work that needs your files or apps goes to your computer.'
          : 'Your computer answers what you write here, also when it needs your files or apps.'
      }
      actions={<Button label="Continue" onPress={onDone} />}
    />
  );
}

export function WhereStep({ onDone }: { onDone: () => void }) {
  const services = useServices();
  const plan = usePlan();
  const [choice, setChoice] = useState<Works | 'cloud'>(() => services.phone.snapshot().works);
  const models = useCloud().billing?.models;
  const { error, run } = useRun();
  // With the three choices a shorter phone has no room for a drawing.
  const tall = useWindowDimensions().height >= 800;
  const owned = plan !== 'basic';
  return (
    <Step
      art={tall ? <DotArt drawing="orb" /> : null}
      title="Where agents work"
      actions={
        <Button
          label="Continue"
          onPress={() =>
            void run(async () => {
              await services.setWorks(choice === 'phone' ? 'phone' : 'computer');
              onDone();
            })
          }
        />
      }
    >
      <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
        <Choice
          title="On my computer"
          plan="basic"
          text={models ? 'With your plan, chats are answered here at once.' : 'It does the work.'}
          chosen={choice === 'computer'}
          onPress={() => setChoice('computer')}
        />
        {owned ? (
          <Choice
            title="On their own cloud computer"
            plan="premium"
            text="Works while your computer is off."
            chosen={choice === 'cloud'}
            onPress={() => setChoice('cloud')}
          />
        ) : null}
        {models ? (
          <Choice
            title="Only on this phone"
            plan="basic"
            text="With the plan quota. Without it your computer answers."
            chosen={choice === 'phone'}
            onPress={() => setChoice('phone')}
          />
        ) : null}
      </View>
      <Notice text={error} />
    </Step>
  );
}

function Choice({
  title,
  plan,
  text,
  chosen,
  onPress,
}: {
  title: string;
  plan: Plan;
  text: string;
  chosen: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: chosen }}
      accessibilityLabel={`${title}, ${planNames[plan]}. ${text}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        chosen && styles.chosen,
        pressed && { opacity: 0.75 },
      ]}
    >
      <View style={[styles.radio, chosen && { borderColor: colors.ink }]}>
        {chosen ? <View style={styles.dot} /> : null}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <T kind="item">{title}</T>
        <T kind="small">{text}</T>
        <PlanBadge plan={plan} />
      </View>
    </Pressable>
  );
}

export function PermissionsStep({ onDone }: { onDone: () => void }) {
  return (
    <Step
      oneLine
      title="What Maxelle may use"
      lead="All of this is optional. You can change it later in Settings."
      actions={<Button label="Next" onPress={onDone} />}
    >
      <PermissionList />
    </Step>
  );
}

const styles = StyleSheet.create({
  choice: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.soft,
  },
  chosen: { borderColor: colors.ink },
  radio: {
    width: 20,
    height: 20,
    marginTop: 1,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#9a9a9a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.ink },
});
