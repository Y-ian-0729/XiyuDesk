namespace XiyuDesk;

internal interface INativePanel
{
    bool CanLeave { get; }
    void SetPaused(bool value);
}
