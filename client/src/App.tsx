import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Link } from "react-router-dom";
import { Show, RedirectToSignIn } from "@clerk/react";
import { Loader2, Compass } from "lucide-react";
import RootLayout from "./layouts/RootLayout";
import ErrorBoundary from "./components/ErrorBoundary";

const Landing = lazy(() => import("./pages/Landing"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Knowledge = lazy(() => import("./pages/Knowledge"));
const Assistant = lazy(() => import("./pages/Assistant"));
const PdfViewer = lazy(() => import("./pages/PdfViewer"));

function PageLoading() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-gray-400" role="status" aria-live="polite">
      <Loader2 className="h-8 w-8 animate-spin text-violet-400" />
      <p className="text-xs font-medium">Loading...</p>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="flex min-h-[55vh] flex-col items-center justify-center text-center px-4 gap-4 animate-fade-in">
      <div className="p-3.5 rounded-2xl bg-violet-600/10 border border-violet-500/20 text-violet-400">
        <Compass className="w-8 h-8" />
      </div>
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">Page not found</h1>
        <p className="text-xs sm:text-sm text-gray-400 mt-1.5 max-w-sm">
          The page you are looking for does not exist or may have been moved.
        </p>
      </div>
      <div className="flex items-center gap-3 pt-1">
        <Link
          to="/dashboard"
          className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition"
        >
          Go to Dashboard
        </Link>
        <Link
          to="/"
          className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition"
        >
          Back Home
        </Link>
      </div>
    </div>
  );
}

/**
 * Route protection wrapper.
 * If signed in, render the child component.
 * If signed out, redirect immediately to Clerk's sign-in flow.
 */
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Show when="signed-in">{children}</Show>
      <Show when="signed-out">
        <RedirectToSignIn />
      </Show>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<RootLayout />}>
              <Route index element={<Landing />} />
              <Route
                path="dashboard"
                element={
                  <ProtectedRoute>
                    <Dashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="knowledge"
                element={
                  <ProtectedRoute>
                    <Knowledge />
                  </ProtectedRoute>
                }
              />
              <Route
                path="assistant"
                element={
                  <ProtectedRoute>
                    <Assistant />
                  </ProtectedRoute>
                }
              />
              <Route
                path="viewer/:itemId"
                element={
                  <ProtectedRoute>
                    <PdfViewer />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
