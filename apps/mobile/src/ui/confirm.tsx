import { Button } from './controls';
import { Sheet, useSheet } from './sheet';
import { T } from './text';

export function Confirm({
  title,
  text,
  action,
  keep = 'Keep it',
  onAction,
  onClose,
}: {
  title: string;
  text: string;
  action: string;
  keep?: string;
  onAction(): void;
  onClose(): void;
}) {
  const { ref, close } = useSheet(onClose);
  return (
    <Sheet ref={ref} onClose={onClose}>
      <T kind="heading" accessibilityRole="header">
        {title}
      </T>
      <T kind="note">{text}</T>
      <Button
        label={action}
        onPress={() => {
          onAction();
          close();
        }}
      />
      <Button label={keep} kind="secondary" onPress={close} />
    </Sheet>
  );
}
