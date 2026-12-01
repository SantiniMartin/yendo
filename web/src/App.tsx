import { useEffect, useState } from 'react';
import { estadoConexion, usarSesion, type Sesion } from './api';
import { Chofer } from './pantallas/Chofer';
import { Login } from './pantallas/Login';
import { Operador } from './pantallas/Operador';
import { Pasajero } from './pantallas/Pasajero';

// La sesión se guarda en sessionStorage: sobrevive a recargar la página, pero
// no queda guardada al cerrar la pestaña.
function sesionGuardada(): Sesion | null {
  try {
    const texto = sessionStorage.getItem('yendo-sesion');
    return texto ? (JSON.parse(texto) as Sesion) : null;
  } catch {
    return null;
  }
}

export function App() {
  const [sesion, setSesion] = useState<Sesion | null>(() => {
    const guardada = sesionGuardada();
    usarSesion(guardada);
    return guardada;
  });
  const [conectado, setConectado] = useState(true);

  useEffect(() => estadoConexion(setConectado), []);
  // El navegador avisa cuando pierde y recupera la red.
  useEffect(() => {
    const sinRed = () => setConectado(false);
    const conRed = () => setConectado(true);
    window.addEventListener('offline', sinRed);
    window.addEventListener('online', conRed);
    return () => {
      window.removeEventListener('offline', sinRed);
      window.removeEventListener('online', conRed);
    };
  }, []);

  function entrar(nueva: Sesion | null) {
    usarSesion(nueva);
    setSesion(nueva);
    try {
      if (nueva) sessionStorage.setItem('yendo-sesion', JSON.stringify(nueva));
      else sessionStorage.removeItem('yendo-sesion');
    } catch {
      // Sin almacenamiento (modo privado): la sesión dura hasta recargar.
    }
  }

  return (
    <div className="min-h-screen">
      {!conectado && (
        <div className="sticky top-0 z-10 bg-amber-500 px-4 py-2 text-center text-sm font-medium text-white">
          Sin conexión, reintentando… Lo que hagas se manda cuando vuelva.
        </div>
      )}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <h1 className="text-xl font-bold text-emerald-700">Yendo</h1>
          {sesion && (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-slate-600">
                {sesion.usuario.nombre} · {sesion.usuario.rol}
              </span>
              <button className="boton-secundario py-1" onClick={() => entrar(null)}>
                Salir
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">
        {!sesion && <Login alEntrar={entrar} />}
        {sesion?.usuario.rol === 'pasajero' && <Pasajero sesion={sesion} />}
        {sesion?.usuario.rol === 'chofer' && <Chofer sesion={sesion} />}
        {(sesion?.usuario.rol === 'operador' || sesion?.usuario.rol === 'admin') && <Operador />}
      </main>
    </div>
  );
}
