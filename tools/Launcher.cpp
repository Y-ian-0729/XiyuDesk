// The launcher stays in the process tree until the private Node service exits.
// Only the launcher's inherited environment is changed. Never invoke a shell.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdlib>
#include <cwchar>
#include <string>

namespace {
std::wstring Root() {
    std::wstring path(32768, L'\0');
    const DWORD size = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (!size || size >= path.size()) return {};
    path.resize(size);
    path.resize(path.find_last_of(L'\\') + 1);
    return path;
}

bool Prepare(const std::wstring& root, bool check) {
    for (const auto key : { L"NODE_OPTIONS", L"NODE_PATH", L"DOTNET_STARTUP_HOOKS",
            L"DOTNET_ADDITIONAL_DEPS", L"DOTNET_SHARED_STORE", L"DEEPSEEK_API_KEY",
            L"XIYU_DESKTOP_TOKEN", L"XIYU_SYNC_TOKEN", L"DOTNET_ROLL_FORWARD", L"XIYU_TUTOR_API_KEY" }) {
        if (!check && !std::wcscmp(key, L"XIYU_TUTOR_API_KEY")) continue;
        if (!SetEnvironmentVariableW(key, nullptr) && GetLastError() != ERROR_ENVVAR_NOT_FOUND)
            return false;
    }
    // Limit the stack commit of the local file pool. Never change user or
    // machine environment. The service drops this override before spawning UI.
    if (!GetEnvironmentVariableW(L"UV_THREADPOOL_SIZE", nullptr, 0) &&
        (!SetEnvironmentVariableW(L"UV_THREADPOOL_SIZE", L"1") ||
         !SetEnvironmentVariableW(L"XIYU_PRIVATE_POOL", L"1"))) return false;
    const auto runtime = root + L"runtime";
    const auto dotnet = runtime + L"\\dotnet";
    const DWORD size = GetEnvironmentVariableW(L"PATH", nullptr, 0);
    std::wstring path(size, L'\0');
    if (size) {
        const DWORD length = GetEnvironmentVariableW(L"PATH", path.data(), size);
        if (length >= size) return false;
        path.resize(length);
    }
    path = runtime + L";" + dotnet + L";" + path;
    return SetEnvironmentVariableW(L"DOTNET_ROOT", dotnet.c_str()) &&
        SetEnvironmentVariableW(L"DOTNET_ROOT_X64", dotnet.c_str()) &&
        SetEnvironmentVariableW(L"DOTNET_MULTILEVEL_LOOKUP", L"0") &&
        SetEnvironmentVariableW(L"DOTNET_DISABLE_GUI_ERRORS", L"1") &&
        SetEnvironmentVariableW(L"PATH", path.c_str());
}

bool Start(const std::wstring& root, const wchar_t* relative, const wchar_t* args, DWORD& code) {
    const auto exe = root + relative;
    auto command = L"\"" + exe + L"\" " + args;
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION child{};
    if (!CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
            nullptr, root.c_str(), &startup, &child)) return false;
    CloseHandle(child.hThread);
    const bool ok = WaitForSingleObject(child.hProcess, INFINITE) == WAIT_OBJECT_0 &&
        GetExitCodeProcess(child.hProcess, &code);
    CloseHandle(child.hProcess);
    return ok;
}

int Run(bool check, bool automatic) {
    const auto root = Root();
    if (root.empty() || !Prepare(root, check)) return 1;
    DWORD code = 0;
    constexpr auto node = L"runtime\\node.exe";
    if (check) {
        if (!Start(root, node, L"--input-type=module -e \"import './server/http.js'\"", code)) return 1;
        if (code != 0) return 3;
        if (!Start(root, L"windows\\XiyuDesk.exe", L"--check", code)) return 1;
    } else if (!Start(root, node, automatic ? L"--max-semi-space-size=1 server/start.js --desktop --autostart"
                                            : L"--max-semi-space-size=1 server/start.js --desktop", code)) return 1;
    return static_cast<int>(code);
}
} // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    const bool check = __argc == 2 && !std::wcscmp(__wargv[1], L"--check");
    const bool automatic = __argc == 2 && !std::wcscmp(__wargv[1], L"--autostart");
    if (__argc > 1 && !check && !automatic) return 2;
    int result = 1;
    try { result = Run(check, automatic); }
    catch (...) { result = 1; }
    if (result != 0 && !check && !automatic)
        MessageBoxW(nullptr, L"启动失败。请确认已完整解压 Windows x64 发行包，检查 WebView2 运行时，或重新运行 install.cmd 修复安装。",
            L"汐屿桌面", MB_OK | MB_ICONWARNING);
    return result;
}
