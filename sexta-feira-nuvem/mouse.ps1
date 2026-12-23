# Move o mouse do Windows a pedido do painel. Le um comando por linha:
#   m X Y   move (0 a 65535 na tela principal)
#   d / u   aperta / solta o botao esquerdo
#   ?       responde "pos X Y" com a posicao real do cursor
# Quando a entrada fecha, solta o botao e termina.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
public static class MouseSextaFeira {
  [DllImport("user32.dll")]
  static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")]
  static extern bool GetCursorPos(out Ponto p);
  [DllImport("user32.dll")]
  static extern int GetSystemMetrics(int i);
  [StructLayout(LayoutKind.Sequential)]
  struct Ponto { public int X; public int Y; }
  // Diz onde o cursor ficou de verdade, na mesma escala de 0 a 65535.
  static void Conferir() {
    Ponto p;
    int l = GetSystemMetrics(0), a = GetSystemMetrics(1);
    if (!GetCursorPos(out p) || l < 2 || a < 2) { Console.Out.WriteLine("pos ?"); }
    else { Console.Out.WriteLine("pos " + ((long)p.X * 65535 / (l - 1)) + " " + ((long)p.Y * 65535 / (a - 1))); }
    Console.Out.Flush();
  }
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
        } else if (p[0] == "?") {
          Conferir();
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
