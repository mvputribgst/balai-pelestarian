import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'Terjadi gangguan tak terduga saat menampilkan halaman.';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown): void {
    console.error('Balai Pelestarian UI error boundary:', error);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onReset) {
      this.props.onReset();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex min-h-screen flex-col items-center justify-center bg-white px-6 py-16 text-center text-neutral-950 dark:bg-[#0D0E0D] dark:text-[#F2F2EF]"
        >
          <p className="font-mono text-xs uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
            Balai Pelestarian
          </p>
          <h1 className="mt-3 font-serif text-2xl font-medium">
            Tampilan mengalami kendala sementara
          </h1>
          <p className="mt-2 max-w-md text-sm text-neutral-600 dark:text-neutral-400">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            className="mt-6 rounded-md bg-[#154734] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#103828] dark:bg-[#E8EFEA] dark:text-[#0D0E0D] dark:hover:bg-white"
          >
            Muat Ulang Halaman
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
