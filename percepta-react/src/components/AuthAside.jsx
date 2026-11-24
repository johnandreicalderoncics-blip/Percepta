const AuthAside = () => (
  <aside className="auth-aside">
    <span className="logo-text">percepta<span className="logo-accent">.</span></span>
    <div style={{ display: 'grid', gap: 16 }}>
      <h1>Check your video against <em>this week's</em> trends before you post.</h1>
      <p>
        Percepta reads your draft's speech, on-screen text, caption, hashtags and audio, compares them with
        the ten fastest-growing trends per category on TikTok and Instagram Reels, and tells you what to change.
      </p>
    </div>
    <ol className="auth-points">
      <li><b>01</b><span>Upload a draft of 60 seconds or less with the caption, hashtags and audio you plan to use.</span></li>
      <li><b>02</b><span>Get a Platform Fit Score for TikTok or Instagram Reels.</span></li>
      <li><b>03</b><span>Get a suggested title, caption, hashtags and audio drawn only from active trends.</span></li>
    </ol>
    <p style={{ fontSize: 12.5 }}>Built with Blingify. Percepta estimates trend fit; it does not promise views.</p>
  </aside>
);

export default AuthAside;
