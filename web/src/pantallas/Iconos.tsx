// Íconos de la app, dibujados en SVG (sin librerías ni emojis, para que se vean
// iguales en todos los sistemas). Toman el color del texto (currentColor) y el
// tamaño de la clase que se les pase.

type Props = { className?: string };

function Icono({ className = 'h-5 w-5', children }: Props & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

// Un auto visto de costado.
export function IconoAuto(props: Props) {
  return (
    <Icono {...props}>
      <path d="M5 16H3.5a.5.5 0 0 1-.5-.5V13l2.2-4.4A2 2 0 0 1 7 7.5h8.5a2 2 0 0 1 1.6.8L20 12l1 .5v3a.5.5 0 0 1-.5.5H19" />
      <path d="M9 16h6" />
      <circle cx="7" cy="16.5" r="2" />
      <circle cx="17" cy="16.5" r="2" />
      <path d="M6 12h12" />
    </Icono>
  );
}

export function IconoUbicacion(props: Props) {
  return (
    <Icono {...props}>
      <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </Icono>
  );
}

export function IconoCheck(props: Props) {
  return (
    <Icono {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.8 2.8L16.5 9" />
    </Icono>
  );
}

export function IconoAlerta(props: Props) {
  return (
    <Icono {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5" />
      <path d="M12 16.5h.01" />
    </Icono>
  );
}

export function IconoVolver(props: Props) {
  return (
    <Icono {...props}>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </Icono>
  );
}

export function IconoReloj(props: Props) {
  return (
    <Icono {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Icono>
  );
}

export function IconoRuta(props: Props) {
  return (
    <Icono {...props}>
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7" />
    </Icono>
  );
}

// La estrella va rellena: la calificación se ve por color, no por contorno.
export function IconoEstrella({ className = 'h-7 w-7' }: Props) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2.8 14.8 8.6l6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9L12 2.8Z" />
    </svg>
  );
}
