import { useEffect, useState } from 'react';
import { postJson } from '../api.js';
import { LogoMark, Wordmark } from '../icons.js';

// The pairing link carries the token in the URL fragment, which the browser never sends to a server.
export default function Pair() {
  const [token, setToken] = useState(window.location.hash.slice(1));
  const [error, setError] = useState('');

  const submit = async (): Promise<void> => {
    try {
      await postJson('/api/pair', { token });
      window.location.replace('/');
    } catch (caught) {
      setError(`Pairing failed (${String(caught)}). Run "claudio pair" on the computer for a fresh link.`);
    }
  };

  useEffect(() => {
    if (token.length > 0) void submit();
  }, []);

  return (
    <div className="solo">
      <form
        className="panel solo-panel"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1 className="brand">
          <LogoMark />
          <Wordmark />
        </h1>
        <p>
          Run <code>claudio pair</code> on the computer and scan the QR code, or paste the token it prints.
        </p>
        <input
          className="field"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="Pairing token"
          aria-label="Pairing token"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        {error.length > 0 && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="button accent" type="submit" disabled={token.length === 0}>
          Pair this device
        </button>
      </form>
    </div>
  );
}
