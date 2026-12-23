const ACTION_LABELS = {
  'user.created': 'Created a user account',
  'user.updated': 'Updated a user account',
  'user.deleted': 'Deleted a user account',
  'trend.refresh_started': 'Started a trend refresh',
};

const formatDateTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
};

const AdminActivityList = ({ activities = [] }) => (
  <ol className="admin-activity-list">
    {activities.map((activity) => {
      const actor =
        activity.actor?.name ||
        activity.actor?.email ||
        (activity.actor_user_id ? `Admin ${activity.actor_user_id.slice(0, 8)}` : 'Former admin');
      const changedFields = activity.metadata?.fields;
      const targetId = activity.target_id;

      return (
        <li className="admin-activity-item" key={activity.audit_id}>
          <span className="admin-activity-mark" aria-hidden="true" />
          <div className="admin-activity-copy">
            <strong>{ACTION_LABELS[activity.action] || activity.action.replaceAll('.', ' ')}</strong>
            <span>
              {actor}
              {Array.isArray(changedFields) && changedFields.length > 0
                ? ` · ${changedFields.join(', ')}`
                : ''}
              {targetId ? ` · ${activity.target_type} ${targetId.slice(0, 8)}` : ''}
            </span>
          </div>
          <time className="admin-activity-time" dateTime={activity.created_at}>
            {formatDateTime(activity.created_at)}
          </time>
        </li>
      );
    })}
  </ol>
);

export default AdminActivityList;
