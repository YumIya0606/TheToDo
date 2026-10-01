/**
 * Desktop notifications, without letting a missing plugin take a screen down.
 *
 * The app runs in a browser during development as well as in Tauri, and the
 * notification plugin only exists in the packaged one. Everywhere that fires a
 * reminder used to import it directly, so a browser session threw at the call
 * site. This is the one place that knows about the difference.
 */
export async function notify(title: string, body?: string): Promise<boolean> {
  try {
    const { sendNotification, isPermissionGranted, requestPermission } = await import(
      '@tauri-apps/plugin-notification'
    );
    if (!(await isPermissionGranted())) {
      const asked = await requestPermission();
      if (asked !== 'granted') return false;
    }
    sendNotification({ title, body: body ?? '' });
    return true;
  } catch {
    return false;
  }
}

/** Whether desktop alerts are currently allowed. */
export async function notificationsAllowed(): Promise<boolean> {
  try {
    const { isPermissionGranted } = await import('@tauri-apps/plugin-notification');
    return await isPermissionGranted();
  } catch {
    return false;
  }
}
