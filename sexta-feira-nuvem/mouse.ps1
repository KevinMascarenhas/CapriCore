# Move o mouse do Windows a pedido do painel. Le um comando por linha:
#   m X Y   move (0 a 65535 na tela principal)
#   d / u   aperta / solta o botao esquerdo
# Quando a entrada fecha, solta o botao e termina.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
public static class MouseSextaFeira {
  [DllImport("user32.dll")]
  static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  public static void Rodar() {
    bool preso = false;
    try {
      Console.Out.WriteLine("pronto");
      Console.Out.Flush();
      string linha;
      while ((linha = Console.In.ReadLine()) != null) {
        string[] p = linha.Split(' ');
        if (p[0] == "m" && p.Length == 3) {
          uint x, y;
          if (uint.TryParse(p[1], NumberStyles.None, CultureInfo.InvariantCulture, out x) &&
              uint.TryParse(p[2], NumberStyles.None, CultureInfo.InvariantCulture, out y))
            mouse_event(0x8001, Math.Min(x, 65535u), Math.Min(y, 65535u), 0, UIntPtr.Zero);
        } else if (p[0] == "d" && !preso) {
          mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
          preso = true;
        } else if (p[0] == "u" && preso) {
          mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
          preso = false;
        }
      }
    } finally {
      if (preso) mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    }
  }
}
'@
[MouseSextaFeira]::Rodar()
