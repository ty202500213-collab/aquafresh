import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { api, ApiError, setUnauthorizedHandler, type User } from "./lib/api";
import { navigate } from "./lib/router";
import { Button, UIProvider, useToast } from "./ui/kit";
import { BrandMark } from "./ui/Icon";
import { Landing } from "./auth/Landing";

// Each role's app is loaded on demand, so customers on phones don't download the admin panel.
const CustomerApp = lazy(() => import("./customer/CustomerApp").then((m) => ({ default: m.CustomerApp })));
const AdminApp = lazy(() => import("./admin/AdminApp").then((m) => ({ default: m.AdminApp })));
const DriverApp = lazy(() => import("./driver/DriverApp").then((m) => ({ default: m.DriverApp })));

export default function App() {
  return (
    <UIProvider>
      <Root />
    </UIProvider>
  );
}

function Root() {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = still checking
  const [bootError, setBootError] = useState("");
  const toast = useToast();

  const boot = useCallback(() => {
    setBootError("");
    api
      .me()
      .then((r) => setUser(r.user))
      .catch((e: ApiError) => setBootError(e.message));
  }, []);

  useEffect(() => {
    boot();
    setUnauthorizedHandler(() => {
      setUser((u) => {
        if (u) toast("Your session ended. Please log in again.", "info");
        return null;
      });
    });
  }, [boot, toast]);

  // Pick up role changes made by someone else (e.g. a customer hired as staff) without a reload.
  const role = user?.role;
  useEffect(() => {
    if (!role) return;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      api.me().then((r) => {
        if (r.user && r.user.role !== role) {
          setUser(r.user);
          navigate("/", true);
          toast(r.user.role === "customer" ? "Your account was updated." : "Welcome to the team! Your staff app is ready.", "info");
        }
      }).catch(() => undefined);
    };
    const id = window.setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, [role, toast]);

  const logout = async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
    navigate("/", true);
  };

  if (bootError) {
    return (
      <div className="boot-screen">
        <BrandMark />
        <p>{bootError}</p>
        <Button icon="refresh" onClick={boot}>Try again</Button>
      </div>
    );
  }
  if (user === undefined) {
    return (
      <div className="boot-screen">
        <BrandMark />
        <span className="spinner" />
      </div>
    );
  }
  if (user === null) {
    return (
      <Landing
        onAuthed={(u) => {
          navigate("/", true);
          setUser(u);
        }}
      />
    );
  }

  const loading = (
    <div className="boot-screen">
      <BrandMark />
      <span className="spinner" />
    </div>
  );
  return (
    <Suspense fallback={loading}>
      {user.role === "customer" ? (
        <CustomerApp key={user.id} user={user} onUser={setUser} onLogout={logout} />
      ) : user.role === "delivery_staff" ? (
        <DriverApp key={user.id} user={user} onLogout={logout} />
      ) : (
        <AdminApp key={user.id} user={user} onUser={setUser} onLogout={logout} />
      )}
    </Suspense>
  );
}
