import * as Dialog from '@radix-ui/react-dialog';
import { clsx } from 'clsx';
import { Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import styles from './CompatPanel.module.css';

export function CompatDialog() {
  const [open, setOpen] = useState(false);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" data-testid="dialog-open">
          <Sparkles size={16} aria-hidden="true" />
          Open Compat Dialog
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.dialogOverlay} />
        <Dialog.Content
          className={clsx(styles.dialogContent)}
          data-testid="dialog-content"
          aria-describedby="compat-dialog-desc"
        >
          <Dialog.Title>Radix Dialog Portal</Dialog.Title>
          <Dialog.Description id="compat-dialog-desc">
            Rendered inside a Radix Portal after FrankenKit SSR hydration.
          </Dialog.Description>
          <Dialog.Close asChild>
            <button type="button" data-testid="dialog-close" aria-label="Close dialog">
              <X size={16} aria-hidden="true" />
              Close
            </button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
