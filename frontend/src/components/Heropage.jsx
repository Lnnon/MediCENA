import { ArrowRight } from 'lucide-react'
import heroBackground from '../assets/hero.jpg'

function Heropage({ onGetStarted }) {
  return (
    <section
      className="hero-page"
      style={{ backgroundImage: `url(${heroBackground})` }}
    >
      <div className="hero-content">
        <h1>Welcome to MediCENA</h1>
        <p>
          Connected referrals, medicine requests, and health services across Lucena City.
        </p>
        <button className="hero-button" type="button" onClick={onGetStarted}>
          Get Started
          <ArrowRight size={16} />
        </button>
      </div>
    </section>
  )
}

export default Heropage
