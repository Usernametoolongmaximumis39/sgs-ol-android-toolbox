using System;
using System.IO;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Threading;

internal static class Identity {
    internal static string DefaultFolder {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SgsOlToolbox", "ApkModifier"); }
    }
    static FileStream Lock(string folder) {
        Directory.CreateDirectory(folder);
        for (int i=0;;i++) {
            try { return new FileStream(Path.Combine(folder,"identity.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None); }
            catch (IOException) { if (i >= 100) throw; Thread.Sleep(100); }
        }
    }
    static byte[] NewKey() {
        using (var rsa = new RSACng(3072)) {
            var req = new CertificateRequest("CN=SGSOL Toolbox Local",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature,true));
            using (var cert = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1),DateTimeOffset.UtcNow.AddYears(30)))
                return cert.Export(X509ContentType.Pkcs12,"");
        }
    }
    static void Store(string path, byte[] pfx) {
        byte[] box = ProtectedData.Protect(pfx,null,DataProtectionScope.CurrentUser);
        string tmp = path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            using (var s = new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                s.Write(box,0,box.Length); s.Flush(true);
            }
            File.Move(tmp,path);
        } finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
    internal static byte[] Load(string folder) {
        using (Lock(folder)) {
            string path = Path.Combine(folder,"identity.dpapi");
            if (File.Exists(path)) {
                try { return ProtectedData.Unprotect(File.ReadAllBytes(path),null,DataProtectionScope.CurrentUser); }
                catch (CryptographicException) { throw new IOException("现有签名无法由当前 Windows 用户解密。已保留原文件，请使用原 Windows 账户或个人签名备份。"); }
            }
            byte[] key = NewKey();
            try { Store(path,key); return key; }
            catch { Array.Clear(key,0,key.Length); throw; }
        }
    }
    static X509Certificate2 Open(byte[] pfx, string password) {
        return new X509Certificate2(pfx,password,X509KeyStorageFlags.Exportable | X509KeyStorageFlags.EphemeralKeySet);
    }
    internal static void Backup(string folder, string path, string password) {
        if (String.IsNullOrEmpty(password)) throw new IOException("备份需要密码。");
        byte[] key = Load(folder);
        try {
            using (var c = Open(key,"")) {
                var data = c.Export(X509ContentType.Pkcs12,password);
                using (var f = new FileStream(path, FileMode.CreateNew)) f.Write(data,0,data.Length);
            }
        } finally { Array.Clear(key,0,key.Length); }
    }
    internal static void Restore(string folder, string path, string password) {
        if (new FileInfo(path).Length > 65536) throw new IOException("签名备份文件过大。");
        using (Lock(folder))
        using (var c = Open(File.ReadAllBytes(path),password)) {
            using (var key = c.GetRSAPrivateKey()) {
                if (key == null || key.KeySize < 2048) throw new IOException("备份中没有有效的个人 RSA 私钥。");
            }
            var dest = Path.Combine(folder,"identity.dpapi");
            if (File.Exists(dest)) {
                var current = ProtectedData.Unprotect(File.ReadAllBytes(dest),null,DataProtectionScope.CurrentUser);
                try { using (var own = Open(current,"")) if (!own.Equals(c)) throw new IOException("已有另一份个人签名，未覆盖。恢复到新的签名目录，或使用原 Windows 用户。"); }
                finally { Array.Clear(current,0,current.Length); }
                return;
            }
            var pfx = c.Export(X509ContentType.Pkcs12,"");
            try { Store(dest,pfx); } finally { Array.Clear(pfx,0,pfx.Length); }
        }
    }
}
