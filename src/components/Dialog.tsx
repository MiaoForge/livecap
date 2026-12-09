import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useRegisterDialogHost } from "./Notifications";

export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const registerDialogHost = useRegisterDialogHost();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    registerDialogHost(dialog);
    return () => {
      registerDialogHost(null);
    };
  }, [registerDialogHost]);

  return (
    <dialog
      ref={ref}
      className="native-dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="heading-row">
        <h2>{title}</h2>
        <button onClick={close}>×</button>
      </div>
      {children}
    </dialog>
  );
}
