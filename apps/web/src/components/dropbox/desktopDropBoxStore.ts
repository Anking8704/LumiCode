import { create } from "zustand";

export const useDesktopDropBox = create<{ open: boolean }>(() => ({ open: false }));

export function openDesktopDropBoxDialog() {
  useDesktopDropBox.setState({ open: true });
}

export function closeDesktopDropBoxDialog() {
  useDesktopDropBox.setState({ open: false });
}
