-- Esquema PostgreSQL. Es seguro correrlo varias veces (no borra nada).

CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  rol VARCHAR(10) NOT NULL DEFAULT 'cajero' CHECK (rol IN ('admin', 'cajero', 'cocina')),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS proveedores (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  contacto VARCHAR(120),
  telefono VARCHAR(30),
  email VARCHAR(120),
  direccion VARCHAR(200),
  activo BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS clientes (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  telefono VARCHAR(30),
  email VARCHAR(120),
  notas VARCHAR(255),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS insumos (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  unidad VARCHAR(20) NOT NULL,
  stock NUMERIC(10,2) NOT NULL DEFAULT 0,
  stock_minimo NUMERIC(10,2) NOT NULL DEFAULT 0,
  proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE
);

-- Cada cambio de stock queda registrado (entradas, salidas y conteos)
CREATE TABLE IF NOT EXISTS movimientos_inventario (
  id SERIAL PRIMARY KEY,
  insumo_id INT NOT NULL REFERENCES insumos(id),
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('entrada', 'salida', 'ajuste')),
  cantidad NUMERIC(10,2) NOT NULL,
  stock_resultante NUMERIC(10,2) NOT NULL,
  nota VARCHAR(255),
  usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platos (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  descripcion VARCHAR(255),
  categoria VARCHAR(50) NOT NULL DEFAULT 'General',
  precio NUMERIC(10,2) NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE
);

-- Receta: cuánto de cada insumo lleva una porción del plato
CREATE TABLE IF NOT EXISTS plato_ingredientes (
  plato_id INT NOT NULL REFERENCES platos(id) ON DELETE CASCADE,
  insumo_id INT NOT NULL REFERENCES insumos(id),
  cantidad NUMERIC(10,3) NOT NULL,
  PRIMARY KEY (plato_id, insumo_id)
);

-- ===== Fase 2: pedidos =====
CREATE TABLE IF NOT EXISTS pedidos (
  id SERIAL PRIMARY KEY,
  tipo VARCHAR(10) NOT NULL DEFAULT 'mesa' CHECK (tipo IN ('mesa', 'llevar', 'domicilio')),
  referencia VARCHAR(60),                      -- número de mesa o nombre de quien recoge
  cliente_id INT REFERENCES clientes(id) ON DELETE SET NULL,
  estado VARCHAR(12) NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'preparando', 'listo', 'entregado', 'cancelado')),
  total NUMERIC(10,2) NOT NULL DEFAULT 0,
  pagado BOOLEAN NOT NULL DEFAULT FALSE,
  metodo_pago VARCHAR(15) CHECK (metodo_pago IN ('efectivo', 'tarjeta', 'transferencia')),
  pagado_en TIMESTAMPTZ,
  usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pedidos_creado_idx ON pedidos (creado_en);

-- Cada línea guarda el nombre y el precio del momento, así un cambio de precio no altera pedidos viejos
CREATE TABLE IF NOT EXISTS pedido_items (
  id SERIAL PRIMARY KEY,
  pedido_id INT NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  plato_id INT REFERENCES platos(id) ON DELETE SET NULL,
  nombre VARCHAR(120) NOT NULL,
  precio NUMERIC(10,2) NOT NULL,
  cantidad INT NOT NULL CHECK (cantidad > 0),
  nota VARCHAR(255)
);

-- ===== Domicilio, pago en efectivo y recibo (estas líneas actualizan tablas que ya existían) =====
ALTER TABLE pedidos DROP CONSTRAINT IF EXISTS pedidos_tipo_check;
ALTER TABLE pedidos ADD CONSTRAINT pedidos_tipo_check CHECK (tipo IN ('mesa', 'llevar', 'domicilio'));
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS zona_envio VARCHAR(10) CHECK (zona_envio IN ('centrica', 'rural'));
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS costo_envio NUMERIC(10,2) NOT NULL DEFAULT 0;  -- ya incluido en total
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS direccion VARCHAR(255);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS telefono VARCHAR(30);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS recibido NUMERIC(10,2);   -- dinero que entregó el cliente (efectivo)
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cambio NUMERIC(10,2);

-- ===== Mesas y caja =====
CREATE TABLE IF NOT EXISTS mesas (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(60) NOT NULL,
  capacidad INT NOT NULL DEFAULT 4 CHECK (capacidad > 0),
  activo BOOLEAN NOT NULL DEFAULT TRUE
);

-- Una caja es un turno: se abre con un fondo inicial (caja chica) y se cierra contando el efectivo
CREATE TABLE IF NOT EXISTS cajas (
  id SERIAL PRIMARY KEY,
  estado VARCHAR(10) NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'cerrada')),
  monto_inicial NUMERIC(10,2) NOT NULL DEFAULT 0,
  abierta_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  abierta_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
  cerrada_en TIMESTAMPTZ,
  cerrada_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
  esperado NUMERIC(10,2),     -- efectivo que debía haber al cerrar
  contado NUMERIC(10,2),      -- efectivo que se contó
  diferencia NUMERIC(10,2),   -- contado - esperado (negativo = faltante)
  notas VARCHAR(255)
);
CREATE UNIQUE INDEX IF NOT EXISTS una_sola_caja_abierta ON cajas (estado) WHERE estado = 'abierta';

-- Ingresos y egresos de efectivo durante el turno (compras pequeñas, retiros, etc.)
CREATE TABLE IF NOT EXISTS caja_movimientos (
  id SERIAL PRIMARY KEY,
  caja_id INT NOT NULL REFERENCES cajas(id) ON DELETE CASCADE,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('ingreso', 'egreso')),
  monto NUMERIC(10,2) NOT NULL CHECK (monto > 0),
  concepto VARCHAR(120) NOT NULL,
  usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_id INT REFERENCES mesas(id) ON DELETE SET NULL;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS caja_id INT REFERENCES cajas(id) ON DELETE SET NULL;  -- caja en la que se cobró

-- ===== PIN para cambiar de usuario rápido y costos de los ingredientes =====
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS pin_hash VARCHAR(255);           -- PIN de 4 dígitos (cifrado)
ALTER TABLE insumos ADD COLUMN IF NOT EXISTS costo NUMERIC(12,4) NOT NULL DEFAULT 0;  -- lo que cuesta 1 unidad de medida (Q por lb, por litro...)
ALTER TABLE pedido_items ADD COLUMN IF NOT EXISTS costo NUMERIC(12,4);         -- costo de ingredientes de 1 porción el día del pedido

-- ===== Compras a proveedores: al confirmar, suman al inventario y actualizan el costo de cada insumo =====
CREATE TABLE IF NOT EXISTS compras (
  id SERIAL PRIMARY KEY,
  proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  notas VARCHAR(255),                 -- número de factura, referencia...
  usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS compras_creado_idx ON compras (creado_en);

-- Cada línea guarda nombre, unidad y costo del momento, así la compra no cambia si después se edita el insumo
CREATE TABLE IF NOT EXISTS compra_items (
  id SERIAL PRIMARY KEY,
  compra_id INT NOT NULL REFERENCES compras(id) ON DELETE CASCADE,
  insumo_id INT REFERENCES insumos(id) ON DELETE SET NULL,
  nombre VARCHAR(120) NOT NULL,
  unidad VARCHAR(20) NOT NULL,
  cantidad NUMERIC(12,2) NOT NULL CHECK (cantidad > 0),
  costo_unitario NUMERIC(12,4) NOT NULL CHECK (costo_unitario >= 0),
  subtotal NUMERIC(12,2) NOT NULL
);

-- ===== Tamaños y extras de cada plato =====
-- grupo 'tamano': el cliente elige uno (obligatorio si el plato tiene tamaños). grupo 'extra': puede elegir varios.
-- precio: cuánto suma al precio del plato. cambia_de/cambia_a: cambia un ingrediente por otro (p. ej. leche por deslactosada).
CREATE TABLE IF NOT EXISTS plato_opciones (
  id SERIAL PRIMARY KEY,
  plato_id INT NOT NULL REFERENCES platos(id) ON DELETE CASCADE,
  grupo VARCHAR(10) NOT NULL CHECK (grupo IN ('tamano', 'extra')),
  nombre VARCHAR(60) NOT NULL,
  precio NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (precio >= 0),
  orden INT NOT NULL DEFAULT 0,
  cambia_de INT REFERENCES insumos(id) ON DELETE SET NULL,
  cambia_a INT REFERENCES insumos(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS plato_opciones_plato_idx ON plato_opciones (plato_id);

-- Ingredientes que una opción agrega a la receta (p. ej. Grande: +0.1 litro de leche; Extra tocino: +0.06 lb)
CREATE TABLE IF NOT EXISTS opcion_ingredientes (
  opcion_id INT NOT NULL REFERENCES plato_opciones(id) ON DELETE CASCADE,
  insumo_id INT NOT NULL REFERENCES insumos(id),
  cantidad NUMERIC(10,3) NOT NULL CHECK (cantidad > 0),
  PRIMARY KEY (opcion_id, insumo_id)
);

ALTER TABLE pedido_items ADD COLUMN IF NOT EXISTS opciones VARCHAR(255);  -- texto de lo elegido: "Grande · Extra tocino"
ALTER TABLE pedido_items ADD COLUMN IF NOT EXISTS consumo JSONB;          -- ingredientes de 1 unidad {insumo_id: cantidad}, para devolverlos si se cancela

-- ===== Cuentas separadas: una mesa puede pagar por partes (cada parte es un pedido con su propio cobro) =====
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS separado_de INT REFERENCES pedidos(id) ON DELETE SET NULL;
