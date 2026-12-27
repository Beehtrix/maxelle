/** The model providers the person added, as the service on this computer last listed them. */
import { isLocalAddress, isOwnProvider, ownProviderName } from '@maxelle/core';

export interface OwnProvider {
  id: string;
  name: string;
  url: string;
  models: string[];
  /** The person agreed to this address. */
  ready: boolean;
}
export interface OwnProviderList {
  providers: OwnProvider[];
  /** The file was edited by hand and cannot be read. */
  broken: boolean;
}

let list: OwnProviderList = { providers: [], broken: false };
export const addedProviders = {
  set: (next: OwnProviderList) => void (list = next),
  all: (): readonly OwnProvider[] => list.providers,
  broken: () => list.broken,
  of: (id: string) => list.providers.find((provider) => provider.id === id),
};

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
export const addedName = (id: string): string | undefined =>
  isOwnProvider(id) ? (addedProviders.of(id)?.name ?? ownProviderName(id)) : undefined;
export function addedSharing(id: string): string {
  const { url = '' } = addedProviders.of(id) ?? {};
  const what =
    'Sending a message shares your profile, the selected agent’s instructions and recent conversation with ';
  return isLocalAddress(url)
    ? `${what}the program at ${hostOf(url)} on this computer. That program decides where it goes from there.`
    : `${what}${addedName(id)}${url ? ` at ${hostOf(url)}` : ''}.`;
}
