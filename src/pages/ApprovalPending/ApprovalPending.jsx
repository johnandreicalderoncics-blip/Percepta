import { Link } from 'react-router-dom';
import './ApprovalPending.css';

const ApprovalPending = () => (
  <div className="approval-pending-page">
    <div className="approval-pending-card">
      <div className="approval-pending-logo">
        <span className="logo-text">PERCE<span className="logo-accent">PTA</span></span>
      </div>
      <div className="approval-pending-icon" aria-hidden="true">!</div>
      <h1>Account Pending Approval</h1>
      <p className="approval-pending-message">
        Your account was created successfully. An administrator must approve it before you can sign in.
      </p>
      <ol className="approval-steps">
        <li className="complete">Account created</li>
        <li className="current">Administrator review pending</li>
        <li>Access dashboard after approval</li>
      </ol>
      <p className="approval-pending-help">Questions? Contact your administrator for assistance.</p>
      <Link to="/" className="btn-primary">Return to Login</Link>
    </div>
  </div>
);

export default ApprovalPending;
