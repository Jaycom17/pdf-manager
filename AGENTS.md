# Reglas del repositorio (pdf-manager / Office Manager)

## Limpieza obligatoria después de generar el .exe

Este repositorio acumula decenas de GB en `src-tauri/target` (artefactos de Rust).
Cada vez que se genere el ejecutable portable, el agente DEBE limpiar `target`.

### Procedimiento

1. Ejecutar el build:

   ```powershell
   pnpm build:exe
   ```

2. Verificar que el .exe final existe y es reciente en:

   ```
   release\Office-Manager.exe
   ```

   `tools/build-exe.mjs` copia el binario desde `src-tauri/target/release/pdf-manager.exe`
   a `release/Office-Manager.exe` antes de terminar.

3. Solo si el paso 2 es correcto, limpiar el directorio de compilación con `cargo clean`
   (más seguro que `Remove-Item -Recurse`, que puede seguir enlaces/junctions):

   ```powershell
   cargo clean --manifest-path 'D:\proyectos\pdf-manager\src-tauri\Cargo.toml'
   ```

4. Verificar que no se borró código fuente por accidente:

   ```powershell
   git -C 'D:\proyectos\pdf-manager' status --short
   ```

   Si aparecen archivos marcados como `D` (deleted), restaurarlos de inmediato con
   `git restore .` y avisar al usuario.

5. Confirmar al usuario el tamaño liberado y que `release/Office-Manager.exe` sigue intacto.

### Reglas

- NUNCA borrar `release/` ni `release/Office-Manager.exe`; es el entregable.
- NUNCA borrar `target` antes de verificar que el .exe ya fue copiado a `release/`.
- Si el build falla, NO borrar `target` (se necesita para diagnosticar/recompilar).
- No es necesario conservar `target/release` ni los instaladores de `target/release/bundle`;
  el entregable oficial es `release/Office-Manager.exe`.
- Los respaldos `release/Office-Manager.viejo-*.exe` pueden conservarse o rotarse,
  pero nunca borrarlos sin confirmación del usuario.
