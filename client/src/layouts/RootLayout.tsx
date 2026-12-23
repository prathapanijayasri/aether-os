import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Show, UserButton, SignInButton, SignUpButton } from "@clerk/react";
import { Cpu, LayoutDashboard, ArrowRight, Library, Bot, Sparkles } from "lucide-react";

export default function RootLayout() {
  const location = useLocation();

  const navItems = [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { to: "/knowledge", label: "Knowledge", icon: Library },
    { to: "/assistant", label: "AI Assistant", icon: Bot, isAccent: true },
  ];

  return (
    <div className="flex flex-col min-h-screen bg-[#08090c] text-gray-100 selection:bg-violet-500/30 selection:text-violet-200">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2 focus:rounded-lg focus:bg-violet-600 focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to content
      </a>

      {/* Top Navbar */}
      <header className="sticky top-0 z-40 w-full glass-panel border-b border-white/[0.08] backdrop-blur-xl bg-[#08090c]/85">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 sm:gap-8 min-w-0">
            {/* AetherOS Logo — Clickable to Landing Page */}
            <Link to="/" className="flex items-center gap-2.5 group flex-shrink-0">
              <div className="p-2 rounded-xl bg-violet-600/15 border border-violet-500/30 group-hover:border-violet-500/60 transition-colors duration-200">
                <Cpu className="w-5 h-5 text-violet-400 group-hover:text-violet-300 transition-colors" />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-base sm:text-lg tracking-wider text-white group-hover:text-violet-200 transition-colors">
                  AetherOS
                </span>
                <span className="hidden sm:inline-block text-[10px] uppercase tracking-widest font-semibold px-1.5 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-gray-300">
                  Knowledge OS
                </span>
              </div>
            </Link>

            {/* Desktop Navigation Links (>= 768px) — rendered only when signed in */}
            <Show when="signed-in">
              <nav aria-label="Primary Navigation" className="hidden md:flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = location.pathname.startsWith(item.to);
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors duration-200 ${
                        isActive
                          ? "bg-violet-600/20 text-violet-100 border border-violet-500/30"
                          : "text-gray-300 hover:text-white hover:bg-white/[0.05]"
                      }`}
                    >
                      <Icon className={`w-4 h-4 ${isActive ? "text-violet-400" : "text-gray-400"}`} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>
            </Show>
          </div>

          {/* Right Header Area */}
          <div className="flex items-center gap-3 sm:gap-4 flex-shrink-0">
            <Show when="signed-out">
              <SignInButton mode="modal">
                <button type="button" className="text-xs sm:text-sm font-medium text-gray-300 hover:text-white cursor-pointer px-3 sm:px-4 py-2 rounded-xl hover:bg-white/5 transition-colors">
                  Sign In
                </button>
              </SignInButton>
              <SignUpButton mode="modal">
                <button type="button" className="text-xs sm:text-sm font-medium bg-violet-600 hover:bg-violet-500 text-white cursor-pointer px-3 sm:px-4 py-2 rounded-xl shadow-md shadow-violet-950/40 transition-colors flex items-center gap-1.5 border border-white/10">
                  <Sparkles className="w-3.5 h-3.5 text-violet-200" />
                  <span className="hidden sm:inline">Get Started</span>
                  <span className="sm:hidden">Start</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </SignUpButton>
            </Show>
            <Show when="signed-in">
              <div className="p-0.5 rounded-full ring-2 ring-violet-500/20 hover:ring-violet-500/40 transition-all flex-shrink-0">
                <UserButton />
              </div>
            </Show>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main id="main-content" className="flex-grow max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 min-w-0">
        <Outlet />
      </main>

      {/* Fixed Mobile Bottom Navigation (< 768px) */}
      <Show when="signed-in">
        <nav
          aria-label="Mobile Navigation"
          className="fixed bottom-0 left-0 right-0 z-40 md:hidden glass-panel bg-[#08090c]/95 backdrop-blur-2xl border-t border-white/[0.08] safe-area-bottom shadow-[0_-4px_24px_rgba(0,0,0,0.6)]"
        >
          <div className="grid grid-cols-3 items-center justify-around px-2 pt-1.5 gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname.startsWith(item.to);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-colors duration-200 ${
                    isActive
                      ? "bg-violet-600/20 text-violet-100 border border-violet-500/30"
                      : "text-gray-400 hover:text-gray-200 active:bg-white/5"
                  }`}
                >
                  <Icon className={`w-5 h-5 ${isActive ? "text-violet-400" : "text-gray-400"}`} />
                  <span className="text-[10px] font-semibold mt-1 tracking-tight">
                    {item.label.replace("AI ", "")}
                  </span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      </Show>

      {/* Minimalist Footer */}
      <footer className="border-t border-white/5 bg-black/40 py-5 text-center text-xs text-gray-400 pb-24 md:pb-5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <p>© {new Date().getFullYear()} AetherOS — AI Personal Knowledge Operating System</p>
          <p className="text-[11px] text-gray-500">Private, user-isolated workspace powered by Clerk & MongoDB Atlas</p>
        </div>
      </footer>
    </div>
  );
}
