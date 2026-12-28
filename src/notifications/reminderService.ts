import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { formatRupees } from '../db/ranges';

export type ReminderSource = 'expense' | 'note';

function getNotificationId(source: ReminderSource, id: number): number {
  return (source === 'expense' ? 100_000_000 : 200_000_000) + id;
}

function parseLocalReminderDate(reminderAt: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(
    reminderAt.trim()
  );
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = match[4] ? Number(match[4]) : 6;
  const minute = match[5] ? Number(match[5]) : 0;
  const date = new Date(year, month, day, hour, minute, 0, 0);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

// Cancel any pending Android local notification for a specific item
export async function cancelReminderNotification(
  source: ReminderSource,
  id: number
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.cancel({
      notifications: [{ id: getNotificationId(source, id) }],
    });
  } catch {
    // Ignore if notification did not exist
  }
}

// Schedule an Android local notification for the chosen date & time (default 6:00 AM)
export async function scheduleReminderNotification(
  source: ReminderSource,
  id: number,
  title: string,
  reminderAt: string,
  options?: { amountPaise?: number; isLocked?: boolean }
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  const notificationId = getNotificationId(source, id);
  await cancelReminderNotification(source, id);

  if (!reminderAt.trim()) return;
  const scheduledDate = parseLocalReminderDate(reminderAt);
  if (!scheduledDate || scheduledDate.getTime() <= Date.now()) {
    return;
  }

  try {
    const perms = await LocalNotifications.checkPermissions();
    if (perms.display !== 'granted') {
      const requested = await LocalNotifications.requestPermissions();
      if (requested.display !== 'granted') return;
    }

    const notifTitle =
      source === 'expense' ? 'Expense Reminder' : 'Personal Data Reminder';
    let body = title.trim() || 'Reminder due';
    if (options?.isLocked) {
      body = 'You have a locked Personal Data reminder due';
    } else if (typeof options?.amountPaise === 'number' && options.amountPaise > 0) {
      body = `${body} (${formatRupees(options.amountPaise)})`;
    }

    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId,
          title: notifTitle,
          body,
          schedule: {
            at: scheduledDate,
            allowWhileIdle: true,
          },
        },
      ],
    });
  } catch {
    // Keep app save smooth even if OS denies exact alarm or notification permission
  }
}
