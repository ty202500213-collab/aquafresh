import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, nameInput, type Branch, type Product, type User } from "../lib/api";
import { useAction } from "../lib/hooks";
import { fmtPhone, fmtTime, peso } from "../lib/format";
import { useRoute, navigate } from "../lib/router";
import { BrandMark, Icon, WaterJug } from "../ui/Icon";
import { Alert, Button, Checkbox, Input, NameFields, Segmented, Select } from "../ui/kit";

const DEMO_ACCOUNTS: { group: string; accounts: { label: string; login: string }[] }[] = [
  { group: "All branches", accounts: [{ label: "Owner", login: "owner@aquafresh.test" }] },
  {
    group: "Main · Bunguiao",
    accounts: [
      { label: "Branch Manager", login: "admin1@aquafresh.test" },
      { label: "Driver", login: "driver1@aquafresh.test" },
    ],
  },
  {
    group: "Manicahan",
    accounts: [
      { label: "Branch Manager", login: "admin2@aquafresh.test" },
      { label: "Driver", login: "driver2@aquafresh.test" },
    ],
  },
  {
    group: "Customers",
    accounts: [
      { label: "Rosa (Bunguiao)", login: "rosa@example.test" },
      { label: "Carla (Manicahan)", login: "carla@example.test" },
    ],
  },
];

/** Public home page with prices, branches and the log-in / sign-up card. */
export function Landing({ onAuthed }: { onAuthed: (u: User) => void }) {
  const { segments } = useRoute();
  const mode = segments[0] === "signup" ? "signup" : "login";
  const [products, setProducts] = useState<Product[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const authRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.products().then((r) => setProducts(r.products)).catch(() => undefined);
    api.branches().then((r) => setBranches(r.branches)).catch(() => undefined);
  }, []);

  const goAuth = (m: "login" | "signup") => {
    navigate(m === "signup" ? "/signup" : "/login", true);
    window.setTimeout(() => authRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  };

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="container landing-nav-inner">
          <BrandMark />
          <nav>
            <a href="#prices" onClick={(e) => { e.preventDefault(); document.getElementById("prices")?.scrollIntoView({ behavior: "smooth" }); }}>Prices</a>
            <a href="#branches" onClick={(e) => { e.preventDefault(); document.getElementById("branches")?.scrollIntoView({ behavior: "smooth" }); }}>Branches</a>
            <Button size="sm" variant="secondary" onClick={() => goAuth("login")}>Log in</Button>
            <Button size="sm" onClick={() => goAuth("signup")}>Sign up</Button>
          </nav>
        </div>
      </header>

      <section className="landing-hero">
        <div className="container landing-hero-grid">
          <div className="hero-text">
            <span className="eyebrow-pill"><Icon name="droplet" size={15} /> Purified · Refilled · Delivered</span>
            <h1>Clean water, right to your door.</h1>
            <p>
              Order refills and new gallons online, track every step from pickup to delivery, and pay cash
              or GCash. No more calling and waiting.
            </p>
            <ul className="hero-points">
              <li><Icon name="check" size={18} /> Clear prices, no surprises</li>
              <li><Icon name="check" size={18} /> Live order tracking</li>
              <li><Icon name="check" size={18} /> Delivered from your nearest branch</li>
            </ul>
          </div>
          <div className="auth-card" ref={authRef} id="auth">
            <AuthForm mode={mode} onMode={goAuth} onAuthed={onAuthed} />
          </div>
        </div>
        <div className="hero-wave" aria-hidden="true" />
      </section>

      <section className="landing-section">
        <div className="container">
          <span className="kicker">HOW IT WORKS</span>
          <h2>Four simple steps</h2>
          <div className="steps-grid">
            {[
              ["pin", "Pin your address", "Save your home or office on the map so our crew finds your gate."],
              ["orders", "Place your order", "Choose refills or new gallons, delivery or pick-up, cash or GCash."],
              ["truck", "We swap at your door", "Our crew brings full gallons and takes your empties in the same visit."],
              ["check", "Fresh water delivered", "Track it live and rate your delivery when it arrives."],
            ].map(([icon, title, copy], i) => (
              <article key={title} className="step-card">
                <span className="step-no">{i + 1}</span>
                <Icon name={icon as "pin"} size={26} />
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="landing-section alt" id="prices">
        <div className="container">
          <span className="kicker">PRICES</span>
          <h2>Same price at every branch</h2>
          <div className="price-grid">
            {products.map((p) => (
              <article key={p.id} className="price-card">
                <div className={`product-visual ${p.needs_empty_return ? "" : "full"}`}>
                  <WaterJug full={!p.needs_empty_return} />
                </div>
                <div>
                  <h3>{p.name}</h3>
                  <p>{p.description}</p>
                  <strong className="price">{peso(p.price, true)}</strong>
                  {p.delivery_fee_per_unit > 0 && <small> + {peso(p.delivery_fee_per_unit, true)} delivery per gallon</small>}
                </div>
              </article>
            ))}
            {!products.length && <p className="muted">Prices load when the server is running.</p>}
          </div>
        </div>
      </section>

      <section className="landing-section" id="branches">
        <div className="container">
          <span className="kicker">BRANCHES</span>
          <h2>Find a station near you</h2>
          <div className="branch-grid">
            {branches.map((b) => (
              <article key={b.id} className="branch-card">
                <div className="branch-card-icon"><Icon name="store" /></div>
                <div>
                  <h3>{b.name}</h3>
                  <p>{b.address}</p>
                  <p className="muted">
                    <Icon name="clock" size={15} /> {fmtTime(b.open_time)} – {fmtTime(b.close_time)} · Delivers within {b.delivery_radius_km} km
                  </p>
                  <a className="link" href={`tel:${b.contact_number}`}>
                    <Icon name="phone" size={15} /> {fmtPhone(b.contact_number)}
                  </a>
                </div>
              </article>
            ))}
          </div>
          <div className="cta-band">
            <div>
              <h3>Same-day delivery in batches</h3>
              <p>
                Delivery to your area leaves once {branches[0]?.dispatch_min_gallons ?? 60} gallons are queued or by{" "}
                {branches[0] ? fmtTime(branches[0].dispatch_cutoff_time) : "2:00 PM"}, whichever comes first. In a hurry? Choose Express or pick up at the station.
              </p>
            </div>
            <Button size="lg" iconRight="arrow" onClick={() => goAuth("signup")}>Create a free account</Button>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="container">
          <BrandMark light />
          <p>Purified locally · Delivered responsibly</p>
          <small>Your data is handled in line with the Data Privacy Act of 2012 (RA 10173).</small>
        </div>
      </footer>
    </div>
  );
}

function AuthForm({ mode, onMode, onAuthed }: {
  mode: "login" | "signup"; onMode: (m: "login" | "signup") => void; onAuthed: (u: User) => void;
}) {
  const [form, setForm] = useState({ login: "", password: "", ...nameInput(), email: "", phone: "", privacy_consent: false });
  const [showPw, setShowPw] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [notice, setNotice] = useState("");
  // Signing up with a number that has phone orders: the server texts a code to prove the number is theirs.
  const [codeSent, setCodeSent] = useState("");
  const [code, setCode] = useState("");
  const { busy, error, fields, run, reset } = useAction();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(reset, [mode, reset]);
  useEffect(() => { setForgot(false); setNotice(""); setCodeSent(""); setCode(""); }, [mode]);
  useEffect(() => { setCodeSent(""); setCode(""); }, [form.phone]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run<{ user?: User; needs_code?: boolean; message?: string }>(() =>
      mode === "login"
        ? api.login(form.login, form.password)
        : api.register({
            first_name: form.first_name,
            middle_name: form.middle_name,
            last_name: form.last_name,
            suffix: form.suffix,
            email: form.email,
            phone: form.phone,
            password: form.password,
            privacy_consent: form.privacy_consent,
            code: codeSent ? code : undefined,
          }),
    );
    if (r?.user) onAuthed(r.user);
    else if (r?.needs_code) setCodeSent(r.message ?? "We texted a 6-digit code to your number.");
  };

  if (forgot) {
    return (
      <ForgotPassword
        initialLogin={form.login}
        onCancel={() => setForgot(false)}
        onDone={(login) => {
          setForm((f) => ({ ...f, login, password: "" }));
          setNotice("Password changed. Log in with your new password.");
          setForgot(false);
        }}
      />
    );
  }

  return (
    <>
      <div className="auth-card-head">
        <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
        <p>{mode === "login" ? "Log in to order and track your water." : "It takes less than a minute."}</p>
      </div>
      <Segmented
        value={mode}
        onChange={onMode}
        options={[
          { value: "login", label: "Log in" },
          { value: "signup", label: "Sign up" },
        ]}
      />
      <form className="form-stack" onSubmit={submit} noValidate>
        <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
        {mode === "login" && !error && <Alert tone="ok">{notice}</Alert>}
        {mode === "login" ? (
          <>
            <Input
              label="Email or mobile number"
              autoComplete="username"
              placeholder="you@email.com or 0917 123 4567"
              value={form.login}
              onChange={(e) => set("login", e.target.value)}
            />
            <PasswordInput value={form.password} onChange={(v) => set("password", v)} show={showPw} onToggle={() => setShowPw(!showPw)} autoComplete="current-password" />
            <button type="button" className="link-btn forgot-link" onClick={() => { reset(); setNotice(""); setForgot(true); }}>Forgot password?</button>
          </>
        ) : (
          <>
            <NameFields value={form} errors={fields} onChange={(n) => setForm((f) => ({ ...f, ...n }))} />
            <Input label="Email" type="email" autoComplete="email" value={form.email} error={fields.email} onChange={(e) => set("email", e.target.value)} />
            <Input
              label="Mobile number"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0917 123 4567"
              value={form.phone}
              error={fields.phone}
              hint="Ordered by phone before? Use the same number to see those orders."
              onChange={(e) => set("phone", e.target.value)}
            />
            <PasswordInput value={form.password} onChange={(v) => set("password", v)} show={showPw} onToggle={() => setShowPw(!showPw)} autoComplete="new-password" error={fields.password} placeholder="At least 8 characters" />
            <Checkbox
              checked={form.privacy_consent}
              onChange={(v) => set("privacy_consent", v)}
              error={fields.privacy_consent}
              label="I agree that AquaFresh may store my name, contact number and address to process deliveries, in line with the Data Privacy Act of 2012 (RA 10173)."
            />
            {codeSent && (
              <>
                <Alert tone="info" icon="phone">{codeSent}</Alert>
                <Input
                  label="Code from the text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  error={fields.code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </>
            )}
          </>
        )}
        <Button type="submit" size="lg" block busy={busy} iconRight="arrow">
          {mode === "login" ? "Log in" : codeSent ? "Verify and create account" : "Create account"}
        </Button>
      </form>
      {import.meta.env.DEV && mode === "login" && (
        <div className="demo-accounts">
          <Select
            label="Demo accounts · password123"
            value={DEMO_ACCOUNTS.some((g) => g.accounts.some((a) => a.login === form.login)) ? form.login : ""}
            onChange={(e) => {
              const login = e.target.value;
              if (login) setForm((f) => ({ ...f, login, password: "password123" }));
            }}
          >
            <option value="">Choose a demo account…</option>
            {DEMO_ACCOUNTS.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.accounts.map((a) => (
                  <option key={a.login} value={a.login}>{a.label}</option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>
      )}
    </>
  );
}

/** Forgot password: text a 6-digit code to the account's mobile number, then set a new password with it. */
function ForgotPassword({ initialLogin, onCancel, onDone }: { initialLogin: string; onCancel: () => void; onDone: (login: string) => void }) {
  const [step, setStep] = useState<"ask" | "reset">("ask");
  const [login, setLogin] = useState(initialLogin);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [mismatch, setMismatch] = useState("");
  const { busy, error, fields, run, reset } = useAction();

  const ask = async (e?: FormEvent) => {
    e?.preventDefault();
    const r = await run(() => api.forgotPassword(login.trim()));
    if (r) { setStep("reset"); setCode(""); }
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) { setMismatch("The two passwords don't match."); return; }
    setMismatch("");
    const r = await run(() => api.resetPassword(login.trim(), code, pw));
    if (r) onDone(login.trim());
  };

  return (
    <>
      <div className="auth-card-head">
        <h2>Reset your password</h2>
        <p>{step === "ask" ? "We'll text a 6-digit code to the mobile number on your account." : "Enter the code we texted you and choose a new password."}</p>
      </div>
      {step === "ask" ? (
        <form className="form-stack" onSubmit={ask} noValidate>
          <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
          <Input label="Email or mobile number" autoComplete="username" placeholder="you@email.com or 0917 123 4567"
            value={login} error={fields.login} onChange={(e) => setLogin(e.target.value)} />
          <Button type="submit" size="lg" block busy={busy} disabled={!login.trim()} iconRight="arrow">Text me a code</Button>
          <button type="button" className="link-btn" onClick={onCancel}>Back to log in</button>
        </form>
      ) : (
        <form className="form-stack" onSubmit={save} noValidate>
          <Alert tone="info">If an account with a mobile number matches <strong>{login.trim()}</strong>, we texted it a code. It expires in 10 minutes.</Alert>
          <Alert>{error && !Object.keys(fields).length ? error : ""}</Alert>
          <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456"
            value={code} error={fields.code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          <PasswordInput label="New password" value={pw} onChange={setPw} show={showPw} onToggle={() => setShowPw(!showPw)}
            autoComplete="new-password" error={fields.new_password} placeholder="At least 8 characters" />
          <PasswordInput label="Confirm new password" value={pw2} onChange={setPw2} show={showPw} onToggle={() => setShowPw(!showPw)}
            autoComplete="new-password" error={mismatch} />
          <Button type="submit" size="lg" block busy={busy} disabled={code.length !== 6 || !pw || !pw2} icon="check">Save new password</Button>
          <div className="forgot-row">
            <button type="button" className="link-btn" disabled={busy} onClick={() => { reset(); void ask(); }}>Send a new code</button>
            <button type="button" className="link-btn" onClick={onCancel}>Back to log in</button>
          </div>
          <p className="muted small">No text? Staff without a mobile number on file can ask their branch manager to set a new password.</p>
        </form>
      )}
    </>
  );
}

function PasswordInput({ value, onChange, show, onToggle, error, autoComplete, placeholder, label = "Password" }: {
  value: string; onChange: (v: string) => void; show: boolean; onToggle: () => void;
  error?: string; autoComplete: string; placeholder?: string; label?: string;
}) {
  return (
    <div className="pw-field">
      <Input
        label={label}
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        error={error}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className="pw-toggle" onClick={onToggle}>{show ? "Hide" : "Show"}</button>
    </div>
  );
}
