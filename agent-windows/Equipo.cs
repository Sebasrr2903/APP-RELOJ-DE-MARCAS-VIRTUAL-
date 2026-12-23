using System;
using System.Drawing;
using System.Collections.Generic;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

class Equipo : Form {
    readonly Label details = new Label();
    readonly ComboBox address = new ComboBox();
    readonly Label status = new Label();
    string host, model, system;
    const string Prefix = "AS-PC/1 ";

    static string Field(string key, string value, string fallback) {
        try {
            string text = Convert.ToString(Registry.GetValue(key, value, "")).Trim();
            if (text.Length > 0 && text.Length <= 120) return text;
        } catch (Exception) { }
        return fallback;
    }

    static List<string> Addresses() {
        var found = new List<string>();
        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces()) {
            if (adapter.OperationalStatus != OperationalStatus.Up ||
                adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                adapter.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
            try {
                foreach (var item in adapter.GetIPProperties().UnicastAddresses) {
                    if (item.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    byte[] b = item.Address.GetAddressBytes();
                    bool local = b[0]==10 || (b[0]==172 && b[1]>=16 && b[1]<=31)
                        || (b[0]==192 && b[1]==168);
                    if (local && !found.Contains(item.Address.ToString())) found.Add(item.Address.ToString());
                }
            } catch (NetworkInformationException) { }
        }
        return found;
    }

    void Detect() {
        host = Environment.MachineName;
        model = Field(@"HKEY_LOCAL_MACHINE\HARDWARE\DESCRIPTION\System\BIOS","SystemProductName","Sin modelo");
        string key = @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion";
        system = Field(key,"ProductName","Windows");
        int build;
        if (Int32.TryParse(Field(key,"CurrentBuildNumber","0"),out build) && build>=22000)
            system = system.Replace("Windows 10","Windows 11");
        details.Text = "Equipo    " + host + "\r\nModelo    " + model + "\r\nSistema    " + system;
        address.Items.Clear();
        address.Items.Add("Sin IPv4 privada");
        try { foreach (string ip in Addresses()) address.Items.Add(ip); }
        catch (NetworkInformationException) { }
        address.SelectedIndex = address.Items.Count == 2 ? 1 : 0;
        status.Text = address.Items.Count>2 ? "Varias redes disponibles. Elegí la IPv4 que corresponde." :
            "Revisá la ficha y arrastrala al recuadro de Mi jornada.";
    }

    string Card() {
        return Prefix + new JavaScriptSerializer().Serialize(new {
            host, model, system, lan=address.SelectedIndex>0 ? address.Text : null,
            issued=DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
        });
    }

    public Equipo() {
        Text = "America Service · Equipo de marcación";
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI",10);
        ClientSize = new Size(508,416);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        ForeColor = Color.FromArgb(8,46,92);
        var title = new Label {Text="AMERICA SERVICE    /    Mi equipo",BackColor=ForeColor,
            ForeColor=Color.White,Font=new Font(Font,FontStyle.Bold),TextAlign=ContentAlignment.MiddleLeft,
            Padding=new Padding(20,0,0,0)};
        title.SetBounds(0,0,508,52);
        details.SetBounds(22,68,464,83);
        var label = new Label {Text="IPv4 privada (opcional)"};
        label.SetBounds(22,153,390,24);
        address.DropDownStyle=ComboBoxStyle.DropDownList;
        address.SetBounds(22,180,285,32);
        var refresh=new Button {Text="Actualizar datos"};
        refresh.SetBounds(316,178,170,32);
        refresh.Click+=delegate { Detect(); };
        status.SetBounds(22,222,464,45);
        var drag=new Label {Text="Arrastrá esta ficha a Mi jornada",BackColor=ForeColor,
            ForeColor=Color.White,TextAlign=ContentAlignment.MiddleCenter,Cursor=Cursors.Hand};
        drag.SetBounds(22,268,296,48);
        drag.MouseDown+=delegate(object sender, MouseEventArgs e) {
            if(e.Button==MouseButtons.Left) drag.DoDragDrop(Card(),DragDropEffects.Copy);
        };
        var copy=new Button {Text="Copiar ficha"};
        copy.SetBounds(326,268,160,48);
        copy.Click+=delegate {
            try {
                Clipboard.SetText(Card());
                status.Text="Pegá la ficha en Mi jornada con Ctrl+V. Quedará en el portapapeles hasta que la reemplaces.";
            } catch (System.Runtime.InteropServices.ExternalException) {
                status.Text="No se pudo copiar. Arrastrá la ficha o intentá de nuevo.";
            }
        };
        var note=new Label {Text="La ficha contiene solo los datos mostrados y la hora. El agente no envía datos por internet. En el sitio, revisalos antes de enviar la marca. La ficha vence en 10 minutos."};
        note.SetBounds(22,332,465,80);
        Controls.AddRange(new Control[]{title,details,label,address,refresh,status,drag,copy,note});
        Detect();
    }

    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form=new Equipo()) {
            if (args.Length==1 && args[0]=="--self-test") {
                string card=form.Card();
                return card.StartsWith(Prefix) && form.host.Length>0 && card.Length<=1024 ? 0 : 1;
            }
            Application.Run(form);
        }
        return 0;
    }
}
