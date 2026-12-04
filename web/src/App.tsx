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

  const esPersonal = sesion?.usuario.rol === 'operador' || sesion?.usuario.rol === 'admin';

  return (
    // El chofer maneja: toda su pantalla es oscura, para no encandilar de noche.
    <div className={`min-h-screen ${sesion?.usuario.rol === 'chofer' ? 'bg-tinta-900' : ''}`}>
      {!conectado && (
        <div className="sticky top-0 z-30 bg-amber-500 px-4 py-2 text-center text-sm font-medium text-white">
          Sin conexión, reintentando… Lo que hagas se manda cuando vuelva.
        </div>
      )}
      <header className="sticky top-0 z-20 bg-marca-500 text-tinta-900 shadow-sm">
        <div className={`mx-auto flex items-center justify-between px-4 py-3 ${esPersonal ? 'max-w-5xl' : 'max-w-xl'}`}>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
            <img src="/logo.png" alt="" className="h-9 w-9 rounded-xl ring-2 ring-tinta-900/10" />
            yendo
          </h1>
          {sesion && (
            <div className="flex items-center gap-2 text-sm">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-tinta-900 font-semibold text-marca-500">
                {sesion.usuario.nombre.charAt(0)}
              </span>
              <span className="hidden leading-tight sm:block">
                {sesion.usuario.nombre}
                <span className="block text-xs capitalize text-tinta-700">{sesion.usuario.rol}</span>
              </span>
              <button className="ml-1 rounded-lg px-2 py-1 font-medium text-tinta-800 hover:bg-tinta-900/10" onClick={() => entrar(null)}>
                Salir
              </button>
            </div>
          )}
        </div>
      </header>
      {/* El panel del personal usa más ancho: tiene lista y detalle lado a lado. */}
      <main className={`mx-auto px-4 py-5 ${esPersonal ? 'max-w-5xl' : 'max-w-xl'}`}>
        {!sesion && <Login alEntrar={entrar} />}
        {sesion?.usuario.rol === 'pasajero' && <Pasajero sesion={sesion} />}
        {sesion?.usuario.rol === 'chofer' && <Chofer sesion={sesion} />}
        {(sesion?.usuario.rol === 'operador' || sesion?.usuario.rol === 'admin') && <Operador sesion={sesion} />}
      </main>
    </div>
  );
}
