import { Component } from 'react';
import type { ReactNode } from 'react';
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  private focusRecovery = (element: HTMLElement | null) => element?.focus();

  render() {
    if (this.state.failed)
      return (
        <main ref={this.focusRecovery} className="shell" id="main-content" tabIndex={-1}>
          <h1>Something went wrong</h1>
          <p>The viewer has closed. Restart the extension session if necessary.</p>
          <a href="/">Return to pairing</a>
        </main>
      );
    return this.props.children;
  }
}
