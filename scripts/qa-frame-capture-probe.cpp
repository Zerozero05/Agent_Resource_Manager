#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <cstdio>

using Microsoft::WRL::ComPtr;

static int report(const char* phase, HRESULT status, const DXGI_OUTPUT_DESC* output = nullptr) {
    std::printf("{\"phase\":\"%s\",\"result\":\"0x%08lX\"", phase, static_cast<unsigned long>(status));
    if (output) {
        const auto& area = output->DesktopCoordinates;
        std::printf(",\"width\":%ld,\"height\":%ld,\"rotation\":%u",
            area.right - area.left, area.bottom - area.top, static_cast<unsigned>(output->Rotation));
    }
    std::printf("}\n");
    return FAILED(status) ? 1 : 0;
}

int main() {
    ComPtr<IDXGIFactory1> factory;
    HRESULT status = CreateDXGIFactory1(IID_PPV_ARGS(&factory));
    if (FAILED(status)) return report("factory", status);

    const POINT origin = { 60, 60 };
    const auto monitor = MonitorFromPoint(origin, MONITOR_DEFAULTTONULL);
    if (!monitor) return report("monitor", E_FAIL);
    for (UINT adapterIndex = 0;; adapterIndex++) {
        ComPtr<IDXGIAdapter1> adapter;
        status = factory->EnumAdapters1(adapterIndex, &adapter);
        if (status == DXGI_ERROR_NOT_FOUND) return report("matching-output", status);
        if (FAILED(status)) return report("adapter", status);
        for (UINT outputIndex = 0;; outputIndex++) {
            ComPtr<IDXGIOutput> output;
            status = adapter->EnumOutputs(outputIndex, &output);
            if (status == DXGI_ERROR_NOT_FOUND) break;
            if (FAILED(status)) return report("output", status);
            DXGI_OUTPUT_DESC description = {};
            status = output->GetDesc(&description);
            if (FAILED(status)) return report("output-description", status);
            if (!description.AttachedToDesktop || description.Monitor != monitor) continue;

            ComPtr<ID3D11Device> device;
            status = D3D11CreateDevice(adapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, nullptr);
            if (FAILED(status)) return report("d3d11-device", status, &description);
            ComPtr<IDXGIOutput1> output1;
            status = output.As(&output1);
            if (FAILED(status)) return report("dxgi-output1", status, &description);
            ComPtr<IDXGIOutputDuplication> duplication;
            status = output1->DuplicateOutput(device.Get(), &duplication);
            if (FAILED(status)) return report("duplicate-output", status, &description);

            DXGI_OUTDUPL_FRAME_INFO frame = {};
            ComPtr<IDXGIResource> resource;
            status = duplication->AcquireNextFrame(200, &frame, &resource);
            if (SUCCEEDED(status)) {
                const HRESULT released = duplication->ReleaseFrame();
                if (FAILED(released)) return report("release-frame", released, &description);
            }
            return report("acquire-frame", status, &description);
        }
    }
}
