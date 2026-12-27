import * as Apple from 'expo-apple-authentication';
import { Platform } from 'react-native';

async function ask(nonce: string): Promise<string | undefined> {
  try {
    const { identityToken } = await Apple.signInAsync({
      requestedScopes: [Apple.AppleAuthenticationScope.EMAIL],
      nonce,
    });
    if (!identityToken) throw new Error('Apple gave no token.');
    return identityToken;
  } catch (reason) {
    if ((reason as { code?: string }).code === 'ERR_REQUEST_CANCELED') return undefined;
    throw reason;
  }
}

export const apple = Platform.OS === 'ios' ? ask : undefined;
