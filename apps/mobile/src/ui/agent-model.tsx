import { isOwnProvider, ownProviderName, type ModelChoice } from '@maxelle/core';
import { useState } from 'react';
import { fromPress, type Origin } from './origin';
import { planQuota } from '../logic/provider';
import { useCloud } from '../services/context';
import { MenuRow } from './menu-row';
import { Sheet, useSheet } from './sheet';
import { T } from './text';

const computerOnly: Record<string, string> = {
  openai: 'OpenAI',
  gemini: 'Gemini',
  ollama: 'Ollama',
  'codex-sdk': 'Codex',
  'claude-sdk': 'Claude Code',
  antigravity: 'Antigravity',
};
const nameOf = ({ provider, model }: ModelChoice) =>
  provider === planQuota.id
    ? planQuota.label
    : `${computerOnly[provider] ?? (isOwnProvider(provider) ? ownProviderName(provider) : provider)}, ${model}`;

export function AgentModel({
  value,
  onChange,
}: {
  value: ModelChoice | undefined;
  onChange: (next: ModelChoice | undefined) => void;
}) {
  const [open, setOpen] = useState<{ origin?: Origin | undefined }>();
  const fallback = useCloud().billing?.models ? planQuota.label : 'your computer';
  const elsewhere = value && value.provider !== planQuota.id;
  return (
    <>
      <MenuRow
        icon="settings"
        title="Model"
        next
        note={value ? nameOf(value) : `Default: ${fallback}`}
        onPress={(event) => fromPress(event, (origin) => setOpen({ origin }))}
      />
      {elsewhere ? <T kind="small">Only your computer can run this model.</T> : null}
      {open ? (
        <Choices
          origin={open.origin}
          value={value}
          fallback={fallback}
          onClose={() => setOpen(undefined)}
          onChange={onChange}
        />
      ) : null}
    </>
  );
}

function Choices({
  origin,
  value,
  fallback,
  onChange,
  onClose,
}: {
  origin: Origin | undefined;
  value: ModelChoice | undefined;
  fallback: string;
  onChange: (next: ModelChoice | undefined) => void;
  onClose: () => void;
}) {
  const models = useCloud().billing?.models;
  const { ref, close } = useSheet(onClose);
  const choose = (next: ModelChoice | undefined) => {
    onChange(next);
    close();
  };
  const chosen = (provider: string, model: string) =>
    value?.provider === provider && value.model === model;
  const pick = (provider: string, model: string) =>
    choose(chosen(provider, model) ? value : { provider, model });
  return (
    <Sheet ref={ref} origin={origin} onClose={onClose}>
      <T kind="heading" accessibilityRole="header">
        Model
      </T>
      <MenuRow
        icon={value ? undefined : 'check'}
        title="Default"
        note={fallback}
        selected={!value}
        onPress={() => choose(undefined)}
      />
      {models || value?.provider === planQuota.id ? (
        <MenuRow
          icon={value?.provider === planQuota.id ? 'check' : undefined}
          title={planQuota.label}
          note="Included in your Maxelle plan"
          selected={value?.provider === planQuota.id}
          onPress={() =>
            value?.provider === planQuota.id ? close() : pick(planQuota.id, planQuota.model)
          }
        />
      ) : null}
      {value && value.provider !== planQuota.id ? (
        <MenuRow
          icon="check"
          title={nameOf(value)}
          note="Only on your computer"
          selected
          onPress={close}
        />
      ) : null}
    </Sheet>
  );
}
