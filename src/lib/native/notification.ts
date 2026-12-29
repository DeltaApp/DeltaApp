import type { IMessage } from '$lib/types/delta';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
  type Options,
} from '@tauri-apps/plugin-notification';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { platform } from '@tauri-apps/plugin-os';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

/** Linux desktops read the text of a notification as markup: without this, a message could put its own link or heading there. */
export const notificationText = (text: string, os: string) =>
  os === 'linux' ? text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : text;

export async function sendTauriNotification(
  options: Options & {
    extra: { guildId: string | null; channelId: string; type: 'mention' };
  },
) {
  if (!isTauri()) return;

  let permissionGranted = await isPermissionGranted();

  if (!permissionGranted) {
    const permission = await requestPermission();
    permissionGranted = permission === 'granted';
  }

  if (permissionGranted)
    sendNotification({
      ...options,
      body: notificationText(options.body ?? '', platform()),
      icon: 'delta_notification',
    });
}

export async function showMessageOverlay(message: IMessage) {
  if (!isTauri()) return false;

  // skip #mobile
  if (['android', 'ios'].includes(platform())) return false;
  // #desktop
  let overlayWindow = await WebviewWindow.getByLabel('message_overlay');

  if (!overlayWindow) {
    try {
      await invoke('create_notification_window');
      overlayWindow = await WebviewWindow.getByLabel('message_overlay');
      if (!overlayWindow) return false;
      overlayWindow.once('ready', () => {
        overlayWindow!.emitTo('message_overlay', 'message', message);
      });
    } catch {
      return false;
    }
  }

  // first the message, or the window shows the one before for a moment. It hides itself after a while
  await overlayWindow.emitTo('message_overlay', 'message', message);
  await overlayWindow.show();
  return true;
}
