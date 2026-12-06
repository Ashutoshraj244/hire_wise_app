import React, { useEffect, useRef } from 'react';

export default function Modal({ label, onDismiss, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => { dialog.close(); trigger?.focus(); };
  }, []);
  return <dialog ref={ref} aria-label={label} onCancel={event => { event.preventDefault(); onDismiss(); }}
    style={{ width:"100vw", height:"100vh", maxWidth:"100vw", maxHeight:"100vh", padding:0, border:0, background:'transparent', overflow:'visible' }}>{children}</dialog>;
}
