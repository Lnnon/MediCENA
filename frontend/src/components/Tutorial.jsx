import { Play } from 'lucide-react'

function Tutorial() {
  return (
    <section id="tutorial" className="tutorial-section">
      <div className="tutorial-inner">
        <div className="tutorial-copy">
          <span className="section-kicker">About</span>
          <h2>MediCENA</h2>
          <div className="tutorial-columns">
            <p>
              MediCENA connects barangay health centers and the City Health
              Office in Lucena City. Health workers can register patients,
              manage referrals, and coordinate care through a shared online workspace.
            </p>
            <p>
              Patients can follow referral progress and medicine requests.
              Authorized staff can review health records, monitor medicine
              stocks, and use disease maps and analytics to support planning.
            </p>
          </div>
        </div>

        <div className="tutorial-video" aria-label="MediCENA tutorial video">
          <div className="video-frame">
            <div className="video-topbar">
              <div className="video-logo">M</div>
              <div>
                <strong>MediCENA - A progressive web application</strong>
                <span>Email</span>
              </div>
            </div>
            <div className="video-art">
              <div className="video-title">
                <strong>MEDI</strong>CENA
              </div>
              <div className="video-flow">
                <span />
                <span />
                <span />
              </div>
              <button className="play-button" type="button" aria-label="Play tutorial">
                <Play size={34} fill="currentColor" />
              </button>
            </div>
            <div className="video-actions">
              <span>Watch on YouTube</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export default Tutorial
