import './AdminSection.css';

const SECTION_COPY = {
  analytics: {
    title: 'Analytics',
    description: 'System usage analytics will appear here as the analytics data source becomes available.',
  },
  settings: {
    title: 'Settings',
    description: 'Administrative configuration options will appear here when the settings API is available.',
  },
};

const AdminSection = ({ section }) => {
  const content = SECTION_COPY[section] || SECTION_COPY.analytics;

  return (
    <section className="admin-section-page hardcard">
      <h2>{content.title}</h2>
      <p>{content.description}</p>
    </section>
  );
};

export default AdminSection;
