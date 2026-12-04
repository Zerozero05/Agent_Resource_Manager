#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <cstdint>
#include <cstring>
#include <new>

using Microsoft::WRL::ComPtr;

struct MotionCrop {
    ComPtr<IDXGIOutputDuplication> output;
    ComPtr<ID3D11DeviceContext> context;
    ComPtr<ID3D11Texture2D> staging;
    D3D11_BOX crop = {};
    bool captured = false;
    std::int64_t presented = 0;
};

static HRESULT CreateCrop(MotionCrop& result, const RECT& region) {
    ComPtr<IDXGIFactory1> factory;
    HRESULT status = CreateDXGIFactory1(IID_PPV_ARGS(&factory));
    if (FAILED(status)) return status;
    for (UINT adapterIndex = 0;; adapterIndex++) {
        ComPtr<IDXGIAdapter1> adapter;
        status = factory->EnumAdapters1(adapterIndex, &adapter);
        if (FAILED(status)) return status;
        for (UINT outputIndex = 0;; outputIndex++) {
            ComPtr<IDXGIOutput> output;
            status = adapter->EnumOutputs(outputIndex, &output);
            if (status == DXGI_ERROR_NOT_FOUND) break;
            if (FAILED(status)) return status;
            DXGI_OUTPUT_DESC display = {};
            status = output->GetDesc(&display);
            if (FAILED(status)) return status;
            const auto& area = display.DesktopCoordinates;
            if (!display.AttachedToDesktop || region.left < area.left || region.top < area.top ||
                region.right > area.right || region.bottom > area.bottom) continue;
            if (display.Rotation != DXGI_MODE_ROTATION_IDENTITY) return DXGI_ERROR_UNSUPPORTED;

            ComPtr<ID3D11Device> device;
            status = D3D11CreateDevice(adapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, &result.context);
            if (FAILED(status)) return status;
            ComPtr<IDXGIOutput1> duplicable;
            status = output.As(&duplicable);
            if (FAILED(status)) return status;
            status = duplicable->DuplicateOutput(device.Get(), &result.output);
            if (FAILED(status)) return status;

            D3D11_TEXTURE2D_DESC texture = {};
            texture.Width = static_cast<UINT>(region.right - region.left);
            texture.Height = static_cast<UINT>(region.bottom - region.top);
            texture.MipLevels = 1;
            texture.ArraySize = 1;
            texture.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
            texture.SampleDesc.Count = 1;
            texture.Usage = D3D11_USAGE_STAGING;
            texture.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            result.crop = {
                static_cast<UINT>(region.left - area.left), static_cast<UINT>(region.top - area.top), 0,
                static_cast<UINT>(region.right - area.left), static_cast<UINT>(region.bottom - area.top), 1
            };
            return device->CreateTexture2D(&texture, nullptr, &result.staging);
        }
    }
}

extern "C" __declspec(dllexport) HRESULT ArmCreateMotionCrop(int left, int top, int width, int height, MotionCrop** handle) {
    if (!handle || width < 2 || height < 2 || width > 512 || height > 512 || width * height > 35000) return E_INVALIDARG;
    *handle = nullptr;
    auto* session = new (std::nothrow) MotionCrop;
    if (!session) return E_OUTOFMEMORY;
    const RECT region = { left, top, left + width, top + height };
    const HRESULT status = CreateCrop(*session, region);
    if (FAILED(status)) {
        delete session;
        return status;
    }
    *handle = session;
    return S_OK;
}

extern "C" __declspec(dllexport) HRESULT ArmReadMotionCrop(MotionCrop* session, void* destination,
    int bytes, int timeoutMs, std::int64_t* presented, UINT* accumulated) {
    if (!session || !destination || !presented || !accumulated || timeoutMs < 0 || timeoutMs > 200) return E_INVALIDARG;
    const auto width = session->crop.right - session->crop.left;
    const auto height = session->crop.bottom - session->crop.top;
    if (bytes != static_cast<int>(width * height * 4)) return E_INVALIDARG;
    DXGI_OUTDUPL_FRAME_INFO frame = {};
    ComPtr<IDXGIResource> resource;
    const HRESULT acquired = session->output->AcquireNextFrame(static_cast<UINT>(timeoutMs), &frame, &resource);
    const bool fresh = SUCCEEDED(acquired);
    if (!fresh && (acquired != DXGI_ERROR_WAIT_TIMEOUT || !session->captured)) return acquired;

    HRESULT result = S_OK;
    if (fresh) {
        ComPtr<ID3D11Texture2D> image;
        result = frame.ProtectedContentMaskedOut ? E_ACCESSDENIED : resource.As(&image);
        if (SUCCEEDED(result)) {
            session->context->CopySubresourceRegion(session->staging.Get(), 0, 0, 0, 0, image.Get(), 0, &session->crop);
        }
    }
    if (SUCCEEDED(result)) {
        D3D11_MAPPED_SUBRESOURCE mapped = {};
        result = session->context->Map(session->staging.Get(), 0, D3D11_MAP_READ, 0, &mapped);
        if (SUCCEEDED(result)) {
            for (UINT row = 0; row < height; row++) {
                auto* output = static_cast<std::uint8_t*>(destination) + row * width * 4;
                const auto* input = static_cast<const std::uint8_t*>(mapped.pData) + row * mapped.RowPitch;
                std::memcpy(output, input, width * 4);
            }
            session->context->Unmap(session->staging.Get(), 0);
        }
    }
    if (fresh) {
        const HRESULT released = session->output->ReleaseFrame();
        if (SUCCEEDED(result) && FAILED(released)) result = released;
        if (SUCCEEDED(result)) {
            session->captured = true;
            if (frame.LastPresentTime.QuadPart != 0) session->presented = frame.LastPresentTime.QuadPart;
        }
    }
    if (FAILED(result)) return result;
    *presented = session->presented;
    *accumulated = frame.AccumulatedFrames;
    return fresh ? S_OK : S_FALSE;
}

extern "C" __declspec(dllexport) void ArmDestroyMotionCrop(MotionCrop* session) {
    delete session;
}
