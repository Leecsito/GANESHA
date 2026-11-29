-- GANESHA — Datos de prueba para el geoportal
-- Requiere que db/schema.sql ya se haya ejecutado.
-- Este archivo es SOLO para pruebas locales. No usar en producción.
-- Asume una base recién creada, con las tablas vacías y los IDs 1..N libres.

BEGIN;

-- Funcionarios (3)
INSERT INTO funcionarios (nombre, correo, password_hash) VALUES
('María Fernanda Guamán', 'maria.guaman@prueba.test', md5('prueba123')),
('Carlos Andrés Paucar', 'carlos.paucar@prueba.test', md5('prueba123')),
('Luis Alberto Chávez', 'luis.chavez@prueba.test', md5('prueba123'));

-- Ciudadanos (8) con cédulas sintéticas válidas para pruebas
INSERT INTO ciudadanos (cedula, nombre, telefono, correo) VALUES
('0100000017', 'Rosa Elena Yumbay', '0990000001', 'rosa.yumbay@prueba.test'),
('0100000025', 'José Miguel Cando', '0990000002', 'jose.cando@prueba.test'),
('0100000033', 'Ana Lucía Morocho', '0990000003', 'ana.morocho@prueba.test'),
('0100000041', 'Pedro Patricio Lema', '0990000004', 'pedro.lema@prueba.test'),
('0100000058', 'Gabriela Alexandra Vimos', '0990000005', 'gabriela.vimos@prueba.test'),
('0100000066', 'Segundo Manuel Quishpe', '0990000006', 'segundo.quishpe@prueba.test'),
('0100000074', 'Diana Carolina Sagñay', '0990000007', 'diana.sagnay@prueba.test'),
('0100000082', 'Byron Xavier Aucancela', '0990000008', 'byron.aucancela@prueba.test');

-- Reportes (15)
INSERT INTO reportes (id, ciudadano_id, funcionario_id, subcategoria_id, codigo_seguimiento, ubicacion, latitud, longitud, urgencia, descripcion, estado, creado_en) VALUES
(1, 1, 1, (SELECT id FROM subcategorias WHERE nombre='Falta de agua'), 'K7M2P-Q9XR4',
 'Av. Daniel León Borja, sector Terminal Terrestre', -1.6578, -78.6602, 'alta',
 'Sin suministro de agua potable desde el 05/11/2026. Afecta a unas 15 viviendas de la calle. Hay una persona adulta mayor con movilidad reducida. Se solicita verificar la causa y coordinar abastecimiento temporal con tanquero.',
 'en atencion', '2026-11-08 09:42'),
(2, 2, NULL, (SELECT id FROM subcategorias WHERE nombre='Bache'), 'B4N8T-W3Y6K',
 'Av. Leopoldo Freire, a una cuadra del Parque Guayaquil', -1.6690, -78.6610, 'media',
 'Bache de unos 50 cm de diámetro en el carril derecho, visible desde el 03/11/2026. Ya ha afectado a varios vehículos. Se solicita bacheo.',
 'pendiente', '2026-11-10 14:15'),
(3, 3, 2, (SELECT id FROM subcategorias WHERE nombre='Luminaria dañada'), 'H6R2V-Z5C9M',
 'Parque Sucre, esquina frente a la iglesia, centro de Riobamba', -1.6710, -78.6472, 'baja',
 'Luminaria apagada desde el 12/10/2026. La esquina queda oscura por la noche. Se solicita reemplazo de la lámpara.',
 'cerrada', '2026-10-15 19:30'),
(4, 4, NULL, (SELECT id FROM subcategorias WHERE nombre='Botadero clandestino'), 'Q3W7X-N8P4T',
 'Terreno baldío junto a la Estación del Ferrocarril', -1.6665, -78.6525, 'media',
 'Acumulación de basura y colchones en terreno baldío desde el 01/11/2026. Se repite cada semana. Se solicita limpieza y control.',
 'pendiente', '2026-11-09 08:10'),
(5, 5, 3, (SELECT id FROM subcategorias WHERE nombre='Descarga al río'), 'M9Y2C-K6B7V',
 'Margen del río Chibunga, cerca de Av. Canónigo Ramos', -1.6600, -78.6750, 'alta',
 'Descarga de líquido de color oscuro y olor fuerte al río observada el 09/11/2026 por una tubería no identificada. Se solicita inspección ambiental.',
 'en atencion', '2026-11-09 17:20'),
(6, 6, 1, (SELECT id FROM subcategorias WHERE nombre='Basura no recolectada'), 'T5P8R-D3H2W',
 'Alrededores del Mercado La Merced', -1.6725, -78.6500, 'media',
 'El carro recolector no pasa desde el 20/10/2026. La basura se acumula en unos 10 locales y veredas. Se solicita recolección.',
 'cerrada', '2026-10-24 07:50'),
(7, 7, NULL, (SELECT id FROM subcategorias WHERE nombre='Perro agresivo'), 'X7N4B-Q8M5K',
 'Parque 21 de Abril', -1.6760, -78.6440, 'alta',
 'Perro agresivo sin dueño visible que ha perseguido a transeúntes desde el 08/11/2026. Hay niños que juegan en la zona. Se solicita intervención.',
 'pendiente', '2026-11-10 18:05'),
(8, 8, 2, (SELECT id FROM subcategorias WHERE nombre='Tapa faltante'), 'C2V9W-H6T3R',
 'Av. Unidad Nacional y Av. Daniel León Borja', -1.6640, -78.6560, 'alta',
 'Tapa de alcantarilla ausente desde el 06/11/2026 en la esquina. Riesgo de caída de peatones y vehículos. Se solicita reposición inmediata.',
 'en atencion', '2026-11-07 10:25'),
(9, 2, 3, (SELECT id FROM subcategorias WHERE nombre='Árbol caído'), 'R8K3M-Z7P2Y',
 'Av. Canónigo Ramos, sector ESPOCH', -1.6580, -78.6780, 'alta',
 'Árbol caído el 28/10/2026 que bloquea un carril de la vía. Se solicita retiro.',
 'cerrada', '2026-10-28 06:40'),
(10, 3, NULL, (SELECT id FROM subcategorias WHERE nombre='Semáforo dañado'), 'W4T6N-B9C5X',
 'Av. Daniel León Borja y calle Primera Constituyente', -1.6650, -78.6570, 'alta',
 'Semáforo apagado desde el 10/11/2026 en intersección concurrida. Riesgo de accidentes. Se solicita reparación o control de tránsito.',
 'pendiente', '2026-11-11 07:15'),
(11, 4, 1, (SELECT id FROM subcategorias WHERE nombre='Sumidero tapado'), 'P9H2Y-M4R7K',
 'Alrededores del Mercado San Alfonso', -1.6745, -78.6528, 'media',
 'Sumidero de aguas lluvias obstruido con basura desde el 14/10/2026. Se empoza agua en la calzada cuando llueve. Se solicita limpieza.',
 'cerrada', '2026-10-18 16:00'),
(12, 5, 2, (SELECT id FROM subcategorias WHERE nombre='Sector sin luz'), 'Z6C5V-K3T8N',
 'Calle lateral de Av. Leopoldo Freire', -1.6700, -78.6625, 'media',
 'Cuatro luminarias seguidas apagadas desde el 04/11/2026. La calle queda a oscuras de noche. Se solicita revisar el circuito.',
 'en atencion', '2026-11-06 20:10'),
(13, 1, NULL, (SELECT id FROM subcategorias WHERE nombre='Fuga de agua'), 'N3M7P-X2W9H',
 'Parque Maldonado, lado norte', -1.6740, -78.6488, 'media',
 'Fuga de agua potable en la acera, visible desde el 09/11/2026, con pérdida continua. Se solicita reparar la tubería.',
 'pendiente', '2026-11-10 09:00'),
(14, 6, 3, (SELECT id FROM subcategorias WHERE nombre='Acera dañada'), 'Y8R4K-C6V3Q',
 'Av. Daniel León Borja, sector Terminal Terrestre', -1.6585, -78.6598, 'baja',
 'Acera rota y desnivelada desde el 05/10/2026. Dificulta el paso de adultos mayores y personas con movilidad reducida. Se solicita reparación.',
 'cerrada', '2026-10-10 11:30'),
(15, 7, NULL, (SELECT id FROM subcategorias WHERE nombre='Local con música alta'), 'D5X9T-P7N2M',
 'Calle Primera Constituyente, centro de Riobamba', -1.6720, -78.6490, 'baja',
 'Local con música a alto volumen hasta la madrugada, los fines de semana desde el 25/10/2026. Se solicita control.',
 'pendiente', '2026-11-09 23:40');

-- Historial (coherente con el estado de cada reporte)
INSERT INTO historial_estados (reporte_id, funcionario_id, estado_anterior, estado_nuevo, cambiado_en) VALUES
(1, 1, 'pendiente', 'en atencion', '2026-11-08 11:00'),
(3, 2, 'pendiente', 'en atencion', '2026-10-16 09:00'),
(3, 2, 'en atencion', 'cerrada', '2026-10-19 15:30'),
(5, 3, 'pendiente', 'en atencion', '2026-11-10 08:30'),
(6, 1, 'pendiente', 'en atencion', '2026-10-24 10:00'),
(6, 1, 'en atencion', 'cerrada', '2026-10-26 14:00'),
(8, 2, 'pendiente', 'en atencion', '2026-11-07 12:00'),
(9, 3, 'pendiente', 'en atencion', '2026-10-28 08:00'),
(9, 3, 'en atencion', 'cerrada', '2026-10-28 16:45'),
(11, 1, 'pendiente', 'en atencion', '2026-10-19 09:15'),
(11, 1, 'en atencion', 'cerrada', '2026-10-22 13:00'),
(12, 2, 'pendiente', 'en atencion', '2026-11-08 10:00'),
(14, 3, 'pendiente', 'en atencion', '2026-10-12 09:00'),
(14, 3, 'en atencion', 'cerrada', '2026-10-20 12:00');

-- Ajustar secuencia de reportes tras los ids manuales
SELECT setval('reportes_id_seq', (SELECT MAX(id) FROM reportes));

COMMIT;
