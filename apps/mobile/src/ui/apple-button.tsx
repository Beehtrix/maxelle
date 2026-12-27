import * as Apple from 'expo-apple-authentication';
import { target } from './theme';

/** Apple's own button. Its rules leave only the shape and one of three looks to the app. */
export function AppleButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <Apple.AppleAuthenticationButton
      buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={Apple.AppleAuthenticationButtonStyle.WHITE}
      cornerRadius={22}
      testID="apple-sign-in"
      accessibilityState={{ disabled }}
      style={{ height: target, opacity: disabled ? 0.45 : 1 }}
      onPress={() => {
        if (!disabled) onPress();
      }}
    />
  );
}
