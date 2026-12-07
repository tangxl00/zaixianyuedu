#import <Foundation/Foundation.h>

/// libbz2 流式解压：把 .tar.bz2 解压为 tar 文件落盘，避免一次性载入内存。
/// 采用系统 libbz2.tbd，无需第三方依赖与网络资源点。
@interface BZ2Helper : NSObject

/// 解压 bz2 文件到目标 tar 路径。progress 回调参数 0..1（按输入字节比例）。
/// 返回 YES 表示成功；Swift 侧据返回值判断，避免 NSError** 导入限制。
+ (BOOL)decompressAtPath:(NSString *)sourcePath
               toTarPath:(NSString *)tarPath
                progress:(void (^ _Nullable)(float))progress
    NS_SWIFT_NAME(decompress(atPath:toTarPath:progress:));

@end
