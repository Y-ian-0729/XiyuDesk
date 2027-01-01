using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace XiyuDesk;

// A closed, local grammar equivalent to web/automation-language.js. This class
// only constructs a plan. It has no host, network or filesystem access.
internal sealed class StudioLanguage
{
    private static (string Text, string Id)[] Table(params (string Id, string Names)[] entries) =>
        entries.SelectMany(x => x.Names.Split('|').Select(y => (Text: y, x.Id))).OrderByDescending(x => x.Text.Length).ToArray();

    private static readonly (string Text, string Id)[] aliases = Table(
        ("calendar", "日历|日程表|月历"),
        ("tasks", "待办事项|待办清单|任务清单|待办|待办列表"),
        ("notes", "桌面便签|便签|便笺|便利贴|备忘录"),
        ("resources", "系统资源监控|系统资源|系统监控|资源监控|性能监控|CPU监控|电脑监控"),
        ("weather", "天气预报|天气"),
        ("countdown", "倒数日|倒计时|纪念日"),
        ("moyiWrite", "墨忆日记|墨忆速记|墨忆|写日记|日记"),
        ("moyiMood", "心情月历|心情日历"),
        ("moyiReview", "时光回顾|日记回顾"),
        ("kmpCards", "KMP知识卡盒|KMP知识卡|知识卡盒|知识卡片|知识卡|卡片库"),
        ("kmpReview", "KMP今日自测|KMP自测|今日自测|复习计划"),
        ("kmpAsk", "KMP划词讲解|划词讲解|独立讲解|哪里不会点哪里"),
        ("netease", "网易云音乐播放器|网易云播放器|网易云音乐|网易云"),
        ("qq", "QQ音乐播放器|QQ音乐|QQMusic"),
        ("baidu", "百度网盘下载管理|百度网盘下载|百度网盘|百度云盘|百度云下载"));
    private static readonly (string Text, string Id)[] sizes = Table(
        ("compact", "紧凑型|紧凑|小号|小型|迷你|缩小|小一点|调小|小的"),
        ("standard", "标准尺寸|标准|中号|中型|默认大小|常规"),
        ("wide", "宽幅|宽版|横向|宽屏|横版|加宽"),
        ("large", "大号|大型|大尺寸|放大|大一点|调大|大的"));
    private static readonly (string Text, string Id)[] positions = Table(
        ("tl", "左上角|左上方|左上"),
        ("tr", "右上角|右上方|右上"),
        ("bl", "左下角|左下方|左下"),
        ("br", "右下角|右下方|右下"),
        ("t", "顶部居中|上方居中|顶部|上方|上边"),
        ("b", "底部居中|下方居中|底部|下方|下边"),
        ("l", "左侧居中|左边|左侧"),
        ("r", "右侧居中|右边|右侧"),
        ("c", "正中间|正中央|正中|中间|中央|居中"));
    private static readonly (string Text, string Id)[] priorities = Table(
        ("high", "高优先级|优先级高|紧急|重要"),
        ("medium", "中优先级|优先级中|普通优先级"),
        ("low", "低优先级|优先级低"));
    private static readonly (string Text, string Id)[] shapes = Table(
        ("auto", "恢复默认形状|默认形状|自动形状|形状自适应|自适应形状|默认外形|原生形状|恢复为原生|恢复原生|原生"),
        ("square", "直角矩形|直角|方角"),
        ("round", "圆角矩形|圆角"),
        ("pill", "胶囊形|胶囊型|胶囊状|胶囊"),
        ("circle", "圆形|正圆|圆型"));
    private static readonly (string Text, string Id)[] fits = Table(
        ("auto", "自适应布局|内容自适应|自适应内容|自动适应|自适应"),
        ("contain", "等比例显示|等比显示|等比适配|整体缩放"),
        ("flow", "内容重排|重排内容|流式布局"));
    private const string datePattern = @"(?:今天|明天|后天|一周后|[0-9零一二三四五六七八九十两]{1,4}天(?:之)?后|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|\d{4}[-/]\d{1,2}[-/]\d{1,2})";
    private const string timePattern = @"^(?:每天|每日)(?:的)?(凌晨|清晨|早晨|早上|上午|中午|下午|傍晚|晚上)?(?:(\d{1,2}):(\d{2})|([0-9零〇一二三四五六七八九十两]{1,3})(?:点|时)(?:整|(半)|([0-9零〇一二三四五六七八九十两]{1,3})分?)?)";
    private const string scaling = @"(?:等比例?|按比例)?(放大|调大|缩小|调小|缩放)(到|至|为|成)?(?:(?:原来|当前)的?)?(\d{1,3}(?:\.\d{1,2})?)(%|倍)";
    private const string proportion = @"(?:锁定|固定|保持)?(?:宽高比|长宽比|比例)?(?:调整为|改为|设为|为|是|:)?(宽屏|宽幅|横版|横向|竖版|竖向)?(\d{1,5})(?::|∶|比)(\d{1,5})";
    private const string aspectWords = @"正方形|方形|自由比例|自由拉伸|(?:取消锁定|解除锁定|解锁|锁定|保持|固定)(?:小?组件)?的?(?:当前|原有|原始)?(?:宽高比|长宽比|比例)|(?:取消|解除)?(?:宽高比|长宽比|比例)(?:锁定|解锁)";
    private const string layoutWords = @"(?:放到|放在|摆在|放置|移动到|移到|设为|调成|调整为|改为|改成|切换为|切换到|设置为|变成|设置|配置|调整|创建|新建|新增|添加|增加|加入|加上|加到|做成|做|显示|贴上|贴|放|加|摆|把|将|在|给|一?[个张项条块]|小?组件|面板|卡片|桌面上|桌面|工作台上|工作台|日期为|日期是|日期|目标|名字为|名为|名称为|写入|写上|写下|内容为|内容是|内容|记下|标题为|标题是|大小|尺寸|位置|为|到|的|并且|并|:)";
    private const string intro = @"^(?:请|麻烦)?(?:帮我|给我|替我|为我|我想要|我需要|我要|我想)?(?:再|另外|然后|同时)?(?:(?:新建|创建|添加|设置)(?:一条)?(?:联动)?规则:?)?";
    private const string joiner = @"(?:、|以及|还有|和|与|再(?=加|放|创建|添加)|并(?=加|放|创建|添加))";
    private const string chainedActions = @"(?:并且|并|同时|然后)(?=自动|打开|显示|切换|播放|暂停|提醒|通知|添加|创建|写入|追加)";
    private const string continuation = @"^(?:再)?(?:写入|写上|写下|内容|日期|位置|调成|调整为|改为|改成|设为|设置为|切换为|移到|放在|放到|放大|缩小|缩放|等比|按比例|锁定|解锁|保持|固定|宽高比|比例|大号|小号|标准|紧凑|宽幅|高优先级|中优先级|低优先级|今天|明天|后天|\d{4}[年/-]|\d+天后)";
    private static readonly (string Event, string Pattern)[] conditions = [
        ("project.approval", @"^(?:dsh(?:的)?(?:项目|任务|会话)?|项目|会话)(?:进入|变为|有|出现)?(?:待审批|等待审批|需要审批|请求审批|需要授权)"),
        ("project.done", @"^(?:dsh(?:的)?(?:项目|任务|会话)?|项目|会话)(?:执行|运行|任务|本轮)?(?:已)?(?:完成|结束|执行完毕)"),
        ("focus.start", @"^(?:开始(?:一轮)?专注(?:计时|模式)?|进入专注模式|专注(?:计时|模式)?开始)"),
        ("focus.end", @"^(?:结束专注(?:计时|模式)?|专注(?:计时|模式)?(?:结束|完成|到时)|完成(?:一轮)?专注)"),
        ("task.done", @"^(?:(?:完成|勾选)(?:了)?(?:一[项条个])?待办(?:事项)?|待办(?:事项)?(?:已|被)?(?:完成|勾选))"),
        ("task.add", @"^(?:(?:添加|新建|新增)(?:一[项条个])?待办(?:事项)?|待办(?:事项)?(?:创建|添加|新增))"),
        ("calendar.select", @"^(?:(?:在)?日历(?:里|中|上)?(?:选择|选中|点击|切换)(?:了)?(?:某个|一个)?(?:日期|一天)|(?:选中|选择)日期)"),
        ("download.new", @"^(?:(?:百度网盘|网盘|文件)?下载(?:完成|结束|成功)|下载目录(?:新增|出现)(?:新)?文件)"),
        ("music.end", @"^(?:(?:本地)?(?:歌曲|音乐|曲目)(?:播放)?(?:结束|完成|播完)|一首歌(?:播放结束|播完))"),
        ("diary.saved", @"^(?:保存(?:一篇)?(?:墨忆)?日记|(?:墨忆)?日记(?:保存|写完))"),
        ("card.saved", @"^(?:保存(?:一张)?(?:kmp)?知识卡(?:片)?|(?:kmp)?知识卡(?:片)?保存)")];

    private const string quoted = @"[\uE000-\uE03F]";
    private readonly Dictionary<string, string?> lookup = new(StringComparer.Ordinal);
    private readonly List<string> quotes = [];
    private readonly DateOnly today;
    private readonly string[] names;
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    private static string Normalize(string text) => Regex.Replace(text.Normalize(NormalizationForm.FormKC), @"\s+", "").ToLowerInvariant();

    private StudioLanguage(IEnumerable<KeyValuePair<string, string>> items, DateOnly today)
    {
        this.today = today;
        void Add(string id, string name)
        {
            var key = Normalize(name);
            if (key.Length == 0 || key.Any(c => c is >= '\uE000' and <= '\uE03F')) return;
            lookup[key] = lookup.TryGetValue(key, out var old) && old != id ? null : id;
        }
        foreach (var alias in aliases) Add(alias.Id, alias.Text);
        foreach (var pair in items)
            if (StudioState.Utility(pair.Key)) Add(pair.Key, pair.Value);
        names = lookup.Keys.OrderByDescending(k => k.Length).ToArray();
    }

    internal static StudioPlan Parse(string input, IEnumerable<KeyValuePair<string, string>> items, DateOnly today)
    {
        if (string.IsNullOrWhiteSpace(input) || input.Length > 1000 ||
            Regex.IsMatch(input, @"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ue000-\ue03f]"))
            throw new StudioError("请填写 1 到 1000 个字的组件或联动需求。");
        try { return new StudioLanguage(items, today).Read(input); }
        catch (Exception ex) when (ex is ArgumentException or FormatException or OverflowException or RegexMatchTimeoutException)
        { throw new StudioError("请检查日期、时间、文字和组件设置。"); }
    }

    private string Protect(string value)
    {
        if (quotes.Count == 64 || value.Any(c => c is '\r' or '\n' or '\t')) throw new StudioError("请把每段内容写在同一行。");
        quotes.Add(value.Trim());
        return ((char)(0xDFFF + quotes.Count)).ToString();
    }

    private string Restore(string s)
    {
        if (!Regex.IsMatch(s, quoted)) return s.Trim();
        if (s.Length != 1) throw new StudioError("请把完整的文字放进同一对引号中。");
        return quotes[s[0] - 0xE000];
    }

    private static int Number(string s)
    {
        if (int.TryParse(s, NumberStyles.None, Inv, out var number)) return number;
        const string digits = "零一二三四五六七八九";
        s = s.Replace('两', '二').Replace('〇', '零');
        if (s.Length == 1 && digits.Contains(s[0])) return digits.IndexOf(s[0]);
        if (!Regex.IsMatch(s, "^[一二三四五六七八九]?十[一二三四五六七八九]?$")) throw new StudioError("请使用明确的天数或时间。");
        var fields = s.Split('十');
        return (fields[0] == "" ? 1 : digits.IndexOf(fields[0])) * 10 + (fields[1] == "" ? 0 : digits.IndexOf(fields[1]));
    }

    private string Day(string text)
    {
        DateOnly day;
        var shortForm = Regex.Match(text, @"^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]$");
        if (!shortForm.Success) shortForm = Regex.Match(text, @"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$");
        if (shortForm.Success)
        {
            var fields = shortForm.Groups;
            int month = Number(fields[2].Value), date = Number(fields[3].Value);
            int year = fields[1].Success ? Number(fields[1].Value) :
                today.Year + ((month, date).CompareTo((today.Month, today.Day)) < 0 ? 1 : 0);
            day = new DateOnly(year, month, date);
        }
        else day = today.AddDays(text switch
        {
            "今天" => 0, "明天" => 1, "后天" => 2, "一周后" => 7, _ => Number(text.Split('天')[0])
        });
        if (day.Year is < 1900 or > 2099) throw new StudioError("只支持 1900 至 2099 年内的有效日期。");
        return day.ToString("yyyy-MM-dd", Inv);
    }

    private static string Time(GroupCollection fields)
    {
        int h = Number(fields[2].Success ? fields[2].Value : fields[4].Value);
        int m = fields[5].Success ? 30 : fields[3].Success ? Number(fields[3].Value) : fields[6].Success ? Number(fields[6].Value) : 0;
        string period = fields[1].Value;
        var invalid = new StudioError("请指定有效的每日时间，例如「每天 08:30 打开日历」。");
        if (h > 23 || m > 59 || period != "" && h > 12) throw invalid;
        switch (period)
        {
            case "中午": if (h is 1 or 2) h += 12; if (h < 11) throw invalid; break;
            case "下午": case "傍晚": case "晚上": if (h is 0 or 12) throw invalid; h += 12; break;
            case "凌晨" when h == 12: h = 0; break;
            case not "" when h == 12: throw invalid;
        }
        return new TimeOnly(h, m).ToString("HH:mm", Inv);
    }

    private static (string? trigger, string? at, string rest) Condition(string raw)
    {
        var clock = Regex.Match(raw, timePattern);
        if (clock.Success) return ("daily", Time(clock.Groups), raw[clock.Length..]);
        string part = Regex.Replace(raw, "^(?:当|每当|每次|如果|一旦)?(?:我)?", "");
        foreach (var (trigger, pattern) in conditions)
        {
            var match = Regex.Match(part, pattern);
            if (!match.Success) continue;
            var tail = part[match.Length..];
            if (trigger == "task.add" && raw == part && !Regex.IsMatch(tail, "^(?:之后|以后|时|后|的时|就|则|自动)")) break;
            return (trigger, null, Regex.Replace(tail, "^(?:了)?(?:的时候|以后|之后|时|后)?", ""));
        }
        return (null, null, raw);
    }

    private StudioRule ReadRule(string trigger, string? at, string input)
    {
        StudioRule Rule(string action, string? value = null)
        {
            var rule = new StudioRule(Guid.NewGuid().ToString("D"), true, trigger, action, value, at);
            if (!rule.Valid()) throw new StudioError("规则无效。请检查长度，避免新增待办时再次新增待办。");
            return rule;
        }
        var text = Regex.Replace(input, "^(?:就|则|请)?(?:自动)?(?:帮我|给我|为我)?(?:自动)?", "");
        if (Regex.IsMatch(text, "^(?:(?:开始|继续|恢复)?播放(?:本地)?音乐|继续播放|恢复播放)$")) return Rule("play");
        if (Regex.IsMatch(text, "^(?:暂停(?:播放)?(?:本地)?音乐|暂停播放)$")) return Rule("pause");
        var scene = Regex.Match(text, "^(?:切换|切|转)(?:桌面方案|方案)?(?:到|至|为)?(日常|专注|项目)(?:方案|模式|桌面|布局)?$");
        if (scene.Success) return Rule("preset", Array.IndexOf(StudioState.Scenes, scene.Groups[1].Value).ToString(Inv));
        var open = Regex.Match(text, "^(?:打开|调出|展开|显示(?!提醒)|速览|查看)(?:组件速览)?(.+)$");
        if (open.Success)
        {
            var word = Regex.Replace(open.Groups[1].Value, "(?:小?组件|面板|卡片组件)$", "");
            return Rule("open", lookup.GetValueOrDefault(word) ?? throw new StudioError("请指定一个已安装的实用组件。"));
        }
        foreach (var (kind, pattern) in new[] {
            ("notify", "^(?:显示提醒|提醒(?:一下)?(?:我)?|通知(?:我)?|提示(?:我)?)"),
            ("task", "^(?:新建|添加|创建|新增|生成|加入|加|转为)(?:一?[项个条])?(?:到)?待办(?:事项)?"),
            ("note", "^(?:新建|添加|创建|新增|写入|写到|记入|写|追加)(?:一?[条张个])?(?:到)?便签")
        })
        {
            var hit = Regex.Match(text, pattern);
            if (!hit.Success) continue;
            var raw = Regex.Replace(text[hit.Length..], "^(?:内容为|内容是|写上)?:?", "");
            return Rule(kind, raw.Length > 0 ? Restore(raw) : "{标题}");
        }
        throw new StudioError("联动仅支持提醒、待办、便签、切换方案、打开组件和本地音乐。");
    }

    private static string? Option(ref string rest, (string Text, string Id)[] choices)
    {
        string? value = null;
        foreach (var (token, id) in choices)
        {
            int at = rest.IndexOf(token, StringComparison.Ordinal);
            if (at < 0) continue;
            if (value != null) throw new StudioError("同一组件的同一选项只能指定一次。");
            value = id;
            rest = rest.Remove(at, token.Length);
        }
        return value;
    }

    private StudioWidget ReadWidget(string raw)
    {
        var key = names.FirstOrDefault(n => raw.Contains(n, StringComparison.Ordinal))
            ?? throw new StudioError("未找到组件。试试「右上角放天气，左侧放日历」。");
        var id = lookup[key] ?? throw new StudioError("有多个同名组件，请先区分名称。");
        var rest = raw.Remove(raw.IndexOf(key, StringComparison.Ordinal), key.Length);
        if (id == "baidu") rest = Regex.Replace(rest, "下载(?:进度|工具)?(?=小?组件)", "");
        if (id is "qq" or "netease") rest = Regex.Replace(rest, "(?:播放控制|遥控器?|播放器)(?=小?组件)", "");
        string? shape = Option(ref rest, shapes), fit = Option(ref rest, fits), aspect = null;
        int? scale = null;
        rest = Regex.Replace(rest, scaling, match =>
        {
            var fields = match.Groups;
            bool up = fields[1].Value.EndsWith('大'), down = fields[1].Value.EndsWith('小');
            bool target = fields[2].Success, times = fields[4].Value == "倍";
            if (times && !target) throw new StudioError("请指定缩放到多少倍。");
            double amount = double.Parse(fields[3].Value, Inv);
            if (times) amount = Math.Round(amount * 100, MidpointRounding.AwayFromZero);
            var percent = target || !(up || down) ? amount : 100 + (up ? amount : -amount);
            if (scale != null || percent < 50 || percent > 200 || percent % 1 != 0 || up && percent <= 100 || down && percent >= 100)
                throw new StudioError("请指定一次 50% 至 200% 的整数缩放目标。");
            scale = (int)percent;
            return "";
        });
        string Proportion(string value)
        {
            if (aspect != null || shape == "circle" && value != "10000") throw new StudioError("请指定一个宽高比，圆形固定为 1:1。");
            aspect = value;
            return "";
        }
        rest = Regex.Replace(rest, proportion, match =>
        {
            double ratio = double.Parse(match.Groups[2].Value, Inv) / double.Parse(match.Groups[3].Value, Inv);
            var direction = match.Groups[1].Value;
            if (!(ratio >= .01 && ratio <= 100) || direction != "" && (direction.StartsWith('竖') ? ratio >= 1 : ratio <= 1))
                throw new StudioError("请核对宽高比和横竖方向。");
            return Proportion(Math.Round(ratio * 10000, MidpointRounding.AwayFromZero).ToString(Inv));
        });
        rest = Regex.Replace(rest, aspectWords, m => Proportion(m.Value.EndsWith("方形", StringComparison.Ordinal)
            ? "10000" : Regex.IsMatch(m.Value, "自由|取消|解除|解锁") ? "free" : "lock"));
        if (shape != null || aspect != null) rest = Regex.Replace(rest, "外框形状|形状|外形|外框", "");
        if (fit != null) rest = Regex.Replace(rest, "内容适配|适配方式", "");
        string? text = null, day = null, priority = null;
        var label = Regex.Match(rest, quoted);
        if (label.Success)
        {
            int max = id switch { "tasks" => 100, "notes" => 500, "countdown" => 32, _ => 0 };
            text = Restore(label.Value);
            if (!StudioState.Text(text, max)) throw new StudioError("请核对便签、待办或倒数日的文字长度。");
            rest = rest.Remove(label.Index, 1);
        }
        else if (Regex.IsMatch(rest, "写上|写入|写下|内容|标题|命名|名为|名称")) throw new StudioError("请用引号标出要添加的文字。");
        if (id is "countdown" or "tasks")
        {
            var found = Regex.Matches(rest, datePattern);
            if (found.Count > 1) throw new StudioError("每条指令只能设置一个日期。");
            if (found.Count == 1)
            {
                day = Day(found[0].Value);
                rest = rest.Remove(found[0].Index, found[0].Length);
            }
        }
        if (id == "tasks")
        {
            priority = Option(ref rest, priorities);
            if (text != null) { day ??= Day("今天"); priority ??= "medium"; }
            else if (day != null || priority != null) throw new StudioError("请用引号标出待办标题。");
        }
        if (id == "countdown" && (text == null) != (day == null)) throw new StudioError("倒数日需要名称和日期。");
        rest = rest.Replace("小组件", "组件");
        var size = Option(ref rest, sizes);
        var position = Option(ref rest, positions);
        var extra = Regex.Replace(rest, layoutWords, "");
        if (size == null && extra is "小" or "大") size = extra == "小" ? "compact" : "large";
        else if (extra != "") throw new StudioError("无法确认全部设置，请核对组件名称、位置和尺寸。");
        if (scale != null && size != null) throw new StudioError("预设尺寸和缩放比例只能选一项。");
        return new(id, size, position, shape, fit, scale, aspect, text, day, priority);
    }

    private List<string> SplitWidgets(string text)
    {
        List<string> pieces = [];
        int from = 0;
        foreach (Match m in Regex.Matches(text, joiner))
        {
            if (names.Any(name =>
            {
                int start = Math.Max(0, m.Index - name.Length + 1);
                int end = Math.Min(text.Length, m.Index + name.Length);
                int hit = text.IndexOf(name, start, end - start, StringComparison.Ordinal);
                return hit >= 0 && hit <= m.Index && hit + name.Length > m.Index;
            })) continue;
            if (m.Value == "并")
            {
                var tail = Regex.Split(text[(m.Index + 1)..], joiner)[0];
                if (Regex.IsMatch(tail, "^放(?:大|到|在)") && !names.Any(n => tail.Contains(n, StringComparison.Ordinal))) continue;
            }
            pieces.Add(text[from..m.Index]);
            from = m.Index + m.Length;
        }
        pieces.Add(text[from..]);
        return pieces;
    }

    private StudioPlan Read(string input)
    {
        List<StudioRule> rules = [];
        List<StudioWidget> widgets = [];
        var masked = Regex.Replace(input, "“[^”]*”|「[^」]*」|『[^』]*』|\"[^\"]*\"|'[^']*'|‘[^’]*’", m => Protect(m.Value[1..^1]))
            .Normalize(NormalizationForm.FormKC);
        if (Regex.IsMatch(masked, "[“”「」『』\"'‘’]")) throw new StudioError("请检查引号是否配对。");
        foreach (var sentence in Regex.Split(masked, @"[;\n。!]+"))
        {
            var parts = sentence.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Select(s =>
            {
                string raw = Regex.Replace(s, @"^(.*?(?:便签(?:写上|写入|写下|内容为|内容是|:)|待办(?:事项)?:|提醒我|通知我|提示我))\s*(.+)$",
                    m => Regex.IsMatch(m.Groups[2].Value, quoted) ? m.Value :
                        m.Groups[1].Value + Protect(Regex.Replace(m.Groups[2].Value, "^:", "")));
                return Regex.Replace(Regex.Replace(Normalize(raw), intro, ""), @"(?:好吗|可以吗|吧)\??$", "");
            }).ToArray();
            for (int i = 0; i < parts.Length; i++)
            {
                var (trigger, at, rest) = Condition(parts[i]);
                if (trigger != null)
                {
                    var effect = rest;
                    if (effect.Length == 0 && i + 1 < parts.Length) effect = parts[++i];
                    if (effect.Length == 0) throw new StudioError("请补充联动动作。");
                    foreach (string step in Regex.Split(effect, chainedActions)) rules.Add(ReadRule(trigger, at, step));
                }
                else
                {
                    var pieces = SplitWidgets(rest);
                    while (i + 1 < parts.Length && (Regex.IsMatch(parts[i + 1], continuation) ||
                        positions.Concat(shapes).Concat(fits).Any(p => parts[i + 1].StartsWith(p.Text, StringComparison.Ordinal))) &&
                        !names.Any(n => parts[i + 1].Contains(n, StringComparison.Ordinal))) pieces[^1] += parts[++i];
                    foreach (string item in pieces)
                    {
                        var w = ReadWidget(item);
                        if (widgets.Any(x => x.Id == w.Id)) throw new StudioError("请将同一组件的设置写在一起。");
                        widgets.Add(w);
                    }
                }
                if (widgets.Count + rules.Count > 12) throw new StudioError("每次最多配置 12 个组件或规则。");
            }
        }
        if (widgets.Count + rules.Count == 0) throw new StudioError("请指定组件或联动规则。");
        return new([..widgets], [..rules]);
    }
}
