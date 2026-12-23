# KoraPay Sandbox — Simulador Completo de Procesamiento de Pagos Fintech

> **Entorno 100% Sandbox / Simulación sin dinero real.** Diseñado para experimentar el ciclo de vida completo de una pasarela de pagos moderna: autorización, captura en 2 pasos, reto 3D Secure (OTP), motor antifraude, libro mayor contable de partida doble (*Ledger*), idempotencia, *webhooks* firmados con HMAC-SHA256 y controles OWASP / estilo PCI-DSS.

## Stack 100% Gratuito (Open Source & Free Tier)
- **Framework:** Next.js (App Router, TypeScript estricto) + Tailwind CSS v4
- **Base de Datos:** Neon PostgreSQL Serverless (`@neondatabase/serverless` + `pg` para CI)
- **ORM y Migraciones:** Drizzle ORM + Drizzle Kit
- **Autenticación y Seguridad:** Sesiones en PostgreSQL (`HttpOnly`/`Secure`/`SameSite=Lax`), `bcryptjs`, Zod, HMAC-SHA256, Anti-SSRF, Rate Limiting, RBAC multi-comercio
- **Pruebas:** Vitest (unitarias, integración PostgreSQL, seguridad OWASP/PCI) + Playwright (E2E)
- **CI/CD y Despliegue:** GitHub Actions + Vercel Free Tier

## Arquitectura y Máquina de Estados

```mermaid
stateDiagram-v2
    [*] --> created
    created --> requires_3ds : 3DS / Riesgo Medio
    created --> authorized : Captura Manual (2 pasos)
    created --> succeeded : Captura Automática
    created --> declined : Antifraude / Emisor (ISO 51/54/82)
    created --> failed : Timeout Emisor (ISO 91)

    requires_3ds --> authorized : OTP Válido (Manual)
    requires_3ds --> succeeded : OTP Válido (Auto)
    requires_3ds --> declined : OTP Inválido / Cancelado
    requires_3ds --> failed : OTP Expirado

    authorized --> captured : Captura Comercio
    authorized --> voided : Anulación (Void)

    succeeded --> partially_refunded : Reembolso Parcial
    captured --> partially_refunded : Reembolso Parcial
    succeeded --> refunded : Reembolso Total
    captured --> refunded : Reembolso Total
    partially_refunded --> refunded : Reembolso Restante
    succeeded --> disputed : Disputa / Contracargo
    captured --> disputed : Disputa / Contracargo
    disputed --> refunded
```

## Credenciales Demo (Sandbox)
Todas las cuentas semilla usan la contraseña: `Sandbox123!`

| Rol | Correo | Capacidades |
|-----|--------|-------------|
| **Admin** | `admin@korapay.dev` | Gestión global de comercios, comisiones, límites antifraude y todas las operaciones |
| **Merchant** | `merchant@korapay.dev` | Capturas, anulaciones, reembolsos, disputas, liquidación T+1, Payment Links, Ledger |
| **Developer** | `dev@korapay.dev` | Llaves API (`pk_test_` / `sk_test_`), consola de *webhooks* e inspector interno (sin mutaciones financieras) |
| **Merchant 2** | `other@novashop.dev` | Comercio aislado para verificar protección Anti-IDOR |

## Tarjetas de Prueba Deterministas (Algoritmo de Luhn)
- `4242 4242 4242 4242` — Visa Aprobación Exitosa
- `5555 5555 5555 4444` — Mastercard Aprobación Exitosa
- `4000 0025 0000 3155` — Visa Reto **3D Secure / OTP** (OTP válido: `123456` | Fallo: `000000`)
- `4000 0000 0000 9995` — Fondos Insuficientes (ISO 51)
- `4000 0000 0000 0069` — Tarjeta Expirada (ISO 54)
- `4000 0000 0000 0127` — CVC Inválido (ISO 82)
- `5105 1051 0510 5100` — Bloqueo Antifraude (Score > 85)
- `3782 8224 6310 005` — Timeout Banco Emisor (ISO 91)

## Desarrollo Local
```bash
cp .env.example .env.local
npm install
npm run db:push
npm run db:seed
npm run dev
```

## Suite de Pruebas
```bash
npm run type-check
npm run lint
npm run test:unit
npm run test:security
npm run test:integration
npm run test:e2e
```
