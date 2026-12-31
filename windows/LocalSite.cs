using System;
using System.Globalization;
using System.Text.RegularExpressions;

namespace XiyuDesk;

internal sealed class LocalSite
{
    public Uri Root { get; }

    private LocalSite(Uri root) => Root = root;

    // Check the raw command line before Uri can normalize aliases or dot segments.
    public static LocalSite? Parse(string[] args)
    {
        if (args.Length != 1) return null;
        var port = Regex.Match(args[0], @"\Ahttp://127\.0\.0\.1:([1-9][0-9]{0,4})/\z");
        if (!port.Success || !ushort.TryParse(port.Groups[1].Value, NumberStyles.None,
                CultureInfo.InvariantCulture, out _)) return null;
        return new LocalSite(new Uri(args[0], UriKind.Absolute));
    }

    public bool AllowsResource(string address, bool media = false)
    {
        // A local audio file chosen in the player is a WebView2 blob, never a document.
        if (media && address.StartsWith("blob:" + Root.AbsoluteUri, StringComparison.Ordinal))
            return Guid.TryParseExact(address[(5 + Root.AbsoluteUri.Length)..], "D", out _);

        return Uri.TryCreate(address, UriKind.Absolute, out var uri) &&
            uri.Scheme == Root.Scheme && uri.Host == Root.Host &&
            uri.Port == Root.Port && uri.UserInfo.Length == 0;
    }
}
