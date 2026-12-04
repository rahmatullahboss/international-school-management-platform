import { Component, type ReactNode } from 'react';

interface Props {
  home: string;
  children: ReactNode;
}
interface State {
  failed: boolean;
}

/** A failed lazy import or task render must not take down the authorized navigation shell. */
export class ManagementTaskBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="management-task-loading" role="alert">
        <h2>এই পৃষ্ঠাটি খোলা যায়নি</h2>
        <p>
          সংযোগ বা সফটওয়্যারের নতুন সংস্করণের কারণে সমস্যা হতে পারে। কোনো লেনদেন পুনরায় পাঠানোর আগে
          তার অবস্থা যাচাই করুন।
        </p>
        <div className="management-priority-actions">
          <button type="button" onClick={() => window.location.reload()}>
            পৃষ্ঠাটি পুনরায় খুলুন
          </button>
          <a href={this.props.home}>ড্যাশবোর্ডে ফিরুন</a>
        </div>
      </section>
    );
  }
}
