import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';

export default function AuthPage() {
  const { signIn, signUp } = useAuth();
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [signUpSuccess, setSignUpSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (isSignUp) {
        const { error } = await signUp(email, password);
        if (error) {
          setError(error.message);
        } else {
          setSignUpSuccess(true);
        }
      } else {
        const { error } = await signIn(email, password);
        if (error) {
          setError(error.message);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  if (signUpSuccess) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 antialiased">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-sm border border-[#DDE5D1] p-8 sm:p-10 text-center">
          <div className="w-16 h-16 bg-[#EEF3E7] rounded-2xl flex items-center justify-center mx-auto mb-4 border border-[#DDE5D1]">
            <svg className="w-8 h-8 text-[#073B2C]" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75" />
            </svg>
          </div>
          <h2 className="font-serif text-2xl font-normal text-[#073B2C] mb-2">Check your email</h2>
          <p className="text-xs text-[#57635A] mb-6 leading-relaxed">
            We sent a confirmation link to <span className="font-semibold text-[#202521]">{email}</span>.
            Click the link to activate your account.
          </p>
          <button
            onClick={() => { setSignUpSuccess(false); setIsSignUp(false); }}
            className="text-[#073B2C] hover:underline font-bold text-xs"
          >
            &larr; Back to sign in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 antialiased">
      <div className="w-full max-w-md">
        {/* Brand Logo & Editorial Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#DDF45B] text-[#073B2C] text-2xl font-bold mb-4 shadow-sm">
            K
          </div>
          <h1 className="font-serif text-3xl font-normal text-[#073B2C] tracking-tight">Kinova</h1>
          <p className="text-xs text-[#57635A] mt-1 font-medium">Family care coordination & medication privacy</p>
        </div>

        {/* Form Card */}
        <div className="bg-white rounded-3xl shadow-sm border border-[#DDE5D1] p-8 sm:p-10">
          <h2 className="font-serif text-xl font-normal text-[#073B2C] mb-6">
            {isSignUp ? 'Create an account' : 'Welcome back'}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-xs font-bold uppercase tracking-wider text-[#57635A] mb-1.5">
                Email address
              </label>
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="w-full px-4 py-2.5 border border-[#DDE5D1] rounded-xl text-[#202521] placeholder:text-[#8A968D] bg-white focus:outline-none focus:ring-2 focus:ring-[#073B2C]/20 focus:border-[#073B2C] transition text-xs"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-bold uppercase tracking-wider text-[#57635A] mb-1.5">
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full px-4 py-2.5 border border-[#DDE5D1] rounded-xl text-[#202521] placeholder:text-[#8A968D] bg-white focus:outline-none focus:ring-2 focus:ring-[#073B2C]/20 focus:border-[#073B2C] transition text-xs"
                placeholder="••••••••"
              />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-4 py-3">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-[#073B2C] hover:bg-[#0B4E3B] disabled:opacity-50 text-[#FAF8F3] font-bold text-xs rounded-xl transition shadow-xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#073B2C]/30"
            >
              {loading ? (
                <span className="inline-flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  {isSignUp ? 'Creating account...' : 'Signing in...'}
                </span>
              ) : (
                isSignUp ? 'Create account' : 'Sign in'
              )}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-[#DDE5D1]/60 text-center">
            <button
              type="button"
              onClick={() => { setIsSignUp(!isSignUp); setError(null); }}
              className="text-xs font-medium text-[#57635A] hover:text-[#073B2C] transition cursor-pointer"
            >
              {isSignUp
                ? 'Already have an account? Sign in'
                : "Don't have an account? Sign up"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
