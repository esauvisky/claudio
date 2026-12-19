import { useState } from 'react';
import { api, postJson } from '../api.js';

// iOS only exposes notifications to a web app installed on the home screen.
export default function Notifications() {
  if (!('Notification' in window)) return <span className="notice">Install to the home screen for notifications</span>;
  return <NotificationsToggle />;
}

function NotificationsToggle() {
  const [permission, setPermission] = useState(Notification.permission);
  const [error, setError] = useState('');

  const enable = async (): Promise<void> => {
    try {
      const registration = await navigator.serviceWorker.register('/service-worker.js');
      const granted = await Notification.requestPermission();
      setPermission(granted);
      if (granted !== 'granted') return;
      const { publicKey } = await api<{ publicKey: string }>('/api/push/key');
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      await postJson('/api/push/subscriptions', subscription.toJSON());
    } catch (caught) {
      setError(String(caught));
    }
  };

  if (error.length > 0) {
    return (
      <span className="notice failed" role="alert">
        Notifications failed. {error}
      </span>
    );
  }
  if (permission === 'granted') return <span className="notice">Notifications on</span>;
  if (permission === 'denied') return <span className="notice">Notifications blocked in browser settings</span>;
  return (
    <button className="button" onClick={() => void enable()}>
      Enable notifications
    </button>
  );
}
