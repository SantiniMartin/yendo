import { useState, type FormEvent } from 'react';
import { ErrorApi, pedir, type Sesion } from '../api';

// Iniciar sesión. Los usuarios de prueba los carga el seed (README, "Usuarios
// de prueba"); todos tienen la contraseña yendo1234.
export function Login({ alEntrar }: { alEntrar: (sesion: Sesion) => void }) {
  const [email, setEmail] = useState('pasajero@yendo.test');
  const [contrasena, setContrasena] = useState('yendo1234');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(evento: FormEvent) {
    evento.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      alEntrar(await pedir<Sesion>('/auth/login', { metodo: 'POST', cuerpo: { email, contrasena } }));
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo conectar con el servidor');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={entrar} className="tarjeta mx-auto mt-6 max-w-sm space-y-4 p-6">
      <div className="text-center">
        <img src="/logo-completo.png" alt="Yendo" className="mx-auto w-40" />
        <p className="text-sm text-slate-500">Moverte por Resistencia, sin vueltas.</p>
      </div>
      <label className="block space-y-1">
        <span className="text-sm text-slate-600">Email</span>
        <input className="campo" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="text-sm text-slate-600">Contraseña</span>
        <input className="campo" type="password" value={contrasena} onChange={(e) => setContrasena(e.target.value)} />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="boton-grande w-full" disabled={enviando}>
        {enviando ? 'Entrando…' : 'Entrar'}
      </button>
      <p className="text-xs text-slate-500">
        De prueba: pasajero@yendo.test, chofer@yendo.test u operador@yendo.test, con la contraseña yendo1234.
      </p>
    </form>
  );
}
