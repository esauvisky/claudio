import { Component, type ReactNode } from 'react';

// Without this, an error thrown while rendering unmounts the whole app and leaves a blank page with no reason.
export default class ErrorScreen extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  render(): ReactNode {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="solo">
        <section className="panel solo-panel">
          <h1 className="brand">Claudio crashed</h1>
          <pre className="crash">{this.state.error.stack}</pre>
          <button className="button accent" onClick={() => window.location.reload()}>
            Reload
          </button>
        </section>
      </div>
    );
  }
}
